import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-bootstrap-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers:{...cors,"Content-Type":"application/json"}});
const env = (name: string) => Deno.env.get(name) ?? "";
const supabaseUrl = env("SUPABASE_URL");
const serviceKey = env("COMPETITION_SERVICE_ROLE_KEY");
const jwtSecret = env("COMPETITION_JWT_SECRET");
const service = createClient(supabaseUrl, serviceKey, {auth:{persistSession:false,autoRefreshToken:false}});

function encodeBase64Url(bytes: Uint8Array): string {
  let binary="";
  for (const byte of bytes) binary+=String.fromCharCode(byte);
  return btoa(binary).replaceAll("+","-").replaceAll("/","_").replace(/=+$/g,"");
}
function textBase64Url(value: string): string { return encodeBase64Url(new TextEncoder().encode(value)); }
async function signJwtMessage(message: string): Promise<string> {
  if (!jwtSecret) throw new Error("JWT signing secret is not configured");
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(jwtSecret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(message)));
  return encodeBase64Url(signature);
}
async function hmacJwt(claims: Record<string,unknown>): Promise<string> {
  const header=textBase64Url(JSON.stringify({alg:"HS256",typ:"JWT"}));
  const payload=textBase64Url(JSON.stringify(claims));
  const message=`${header}.${payload}`;
  return `${message}.${await signJwtMessage(message)}`;
}
function randomSalt(): Uint8Array { return crypto.getRandomValues(new Uint8Array(16)); }
async function pinHash(pin: string, salt: Uint8Array): Promise<string> {
  const material=await crypto.subtle.importKey("raw",new TextEncoder().encode(pin),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:310000,hash:"SHA-256"},material,256);
  return encodeBase64Url(new Uint8Array(bits));
}
function decodeBase64Url(value: string): Uint8Array {
  const padded=value.replaceAll("-","+").replaceAll("_","/")+"===".slice((value.length+3)%4);
  return Uint8Array.from(atob(padded),char=>char.charCodeAt(0));
}
async function verifyPin(pin:string,salt:string,expected:string):Promise<boolean>{
  const actual=await pinHash(pin,decodeBase64Url(salt));
  const left=decodeBase64Url(actual),right=decodeBase64Url(expected);
  if(left.length!==right.length)return false;
  let difference=0;for(let i=0;i<left.length;i++)difference|=left[i]^right[i];return difference===0;
}
async function attemptKey(request:Request,role:string):Promise<string>{
  const forwarded=request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||request.headers.get("cf-connecting-ip")||"unknown";
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(`${role}:${forwarded}`));
  return encodeBase64Url(new Uint8Array(bytes));
}

function matchesSecret(value: string, secret: string): boolean {
  if (!secret || value.length !== secret.length) return false;
  let difference = 0;
  for (let index = 0; index < secret.length; index++) difference |= value.charCodeAt(index) ^ secret.charCodeAt(index);
  return difference === 0;
}

async function verifiedToken(token: unknown, audience: string) {
  if (typeof token !== "string" || token.length > 4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  const [header, payload, signature] = token.split(".");
  if (!matchesSecret(signature, await signJwtMessage(`${header}.${payload}`))) return null;
  const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload)));
  if (claims.iss !== `${supabaseUrl}/auth/v1` || claims.aud !== audience ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000)) return null;
  return {claims, signature};
}

function bearerToken(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
}

async function adminActions(request: Request, body: Record<string, unknown>): Promise<Response> {
  const session = await verifiedToken(bearerToken(request), "authenticated");
  if (session?.claims.app_metadata?.competition_role !== "admin") {
    return json({error: "Administrator session required."}, 401);
  }
  const adminId = session.claims.sub;

  if (body.action === "unlock_admin_actions") {
    const pin = typeof body.pin === "string" ? body.pin.trim() : "";
    const repeated = typeof body.repeated_pin === "string" ? body.repeated_pin.trim() : "";
    if (pin.length < 8 || pin.length > 64 || pin !== repeated) {
      return json({error: "Enter the same administrator PIN in both fields."}, 400);
    }
    const key = await attemptKey(request, "admin");
    const {data: allowed, error: rateError} = await service.rpc("auth_attempt_allowed", {p_key: key});
    if (rateError) throw rateError;
    if (!allowed) return json({error: "Too many attempts. Please wait 15 minutes before trying again."}, 429);

    const {data: credentials, error} = await service.from("admin_credentials")
      .select("pin_salt,pin_hash").eq("singleton", true).eq("admin_id", adminId).maybeSingle();
    if (error) throw error;
    if (!credentials || !await verifyPin(pin, credentials.pin_salt, credentials.pin_hash)) {
      return json({error: "That administrator PIN could not be verified."}, 403);
    }
    await service.rpc("auth_clear_attempt", {p_key: key});
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(now + 300, session.claims.exp);
    const token = await hmacJwt({
      iss: `${supabaseUrl}/auth/v1`, aud: "competition-admin-actions", sub: adminId,
      session: session.signature, iat: now, exp: expiresAt, jti: crypto.randomUUID(),
    });
    return json({token, expires_at: expiresAt});
  }

  if (body.operation !== "end" && body.operation !== "clear") return json({error: "Unknown competition action."}, 400);
  const unlock = await verifiedToken(body.unlock_token, "competition-admin-actions");
  if (!unlock || unlock.claims.sub !== adminId || unlock.claims.session !== session.signature) {
    return json({error: "This section is locked. Enter the administrator PIN twice again."}, 403);
  }
  const {error} = await service.rpc("manage_competition", {
    p_action: body.operation, p_admin_id: adminId, p_unlock_id: unlock.claims.jti,
  });
  if (error?.code === "23514") return json({error: error.message}, 409);
  if (error) throw error;
  return json({ok: true});
}

async function devOverview(request: Request): Promise<Response> {
  const session = await verifiedToken(bearerToken(request), "competition-dev");
  if (session?.claims.app_metadata?.competition_role !== "dev") {
    return json({error: "Developer session required."}, 401);
  }

  const {data: teams, error: teamError} = await service.from("teams")
    .select("id,team_name,members(id,member_number)").order("team_name");
  if (teamError) throw teamError;

  const essaysByMember = new Map<string, Array<Record<string, unknown>>>();
  let cursor: string | undefined;
  while (true) {
    const query = service.from("essays")
      .select("id,member_id,essay_number,raw_score,is_locked,is_dropped").order("id").limit(1000);
    const {data: essays, error} = await (cursor ? query.gt("id", cursor) : query);
    if (error) throw error;
    if (!essays.length) break;
    for (const {id, member_id, ...essay} of essays) {
      if (!essaysByMember.has(member_id)) essaysByMember.set(member_id, []);
      essaysByMember.get(member_id)!.push(essay);
      cursor = id;
    }
  }

  return json(teams.map(team => ({
    ...team,
    members: team.members.map(member => ({...member, essays: essaysByMember.get(member.id) ?? []})),
  })));
}

Deno.serve(async request=>{
  if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(request.method!=="POST")return json({error:"Method not allowed"},405);
  try{
    const body=await request.json();
    if(body.action==="setup")return await configureCredentials(request,body);
    if(body.action==="dev_overview")return await devOverview(request);
    if(body.action==="unlock_admin_actions"||body.action==="manage_competition")return await adminActions(request,body);
    if(body.action!=="login")return json({error:"Unknown action"},400);
    const role=body.role;
    if(role!=="team"&&role!=="admin")return json({error:"Invalid sign-in request"},400);
    const pin=typeof body.pin==="string"?body.pin.trim():"";
    if(pin.length<4||pin.length>64)return json({error:"Enter a valid PIN."},400);
    const isDeveloper = role === "team" && matchesSecret(pin, env("COMPETITION_DEV_PASSWORD"));
    const key=await attemptKey(request,role);
    const {data:allowed,error:rateError}=await service.rpc("auth_attempt_allowed",{p_key:key});
    if(rateError)throw rateError;
    if(!allowed)return json({error:"Too many attempts. Please wait 15 minutes before trying again."},429);
    const now=Math.floor(Date.now()/1000),expiresAt=now+1800;
    if(isDeveloper){
      await service.rpc("auth_clear_attempt",{p_key:key});
      const token=await hmacJwt({iss:`${supabaseUrl}/auth/v1`,aud:"competition-dev",iat:now,exp:expiresAt,sub:crypto.randomUUID(),app_metadata:{competition_role:"dev"}});
      return json({token,expires_at:expiresAt,role:"dev"});
    }
    let identity:{id:string;teamName?:string}|null=null;
    if(role==="team"){
      const {data:credentials,error}=await service.from("team_credentials").select("team_id,pin_salt,pin_hash,teams(team_name)");
      if(error)throw error;
      if(!credentials?.length)return json({error:"Team PINs have not been initialized. Ask the competition administrator to complete setup."},503);
      for(const item of credentials??[]){
        if(await verifyPin(pin,item.pin_salt,item.pin_hash)){
          identity={id:item.team_id,teamName:(item.teams as {team_name:string}|null)?.team_name};break;
        }
      }
    }else{
      const {data:item,error}=await service.from("admin_credentials").select("admin_id,pin_salt,pin_hash").eq("singleton",true).maybeSingle();
      if(error)throw error;
      if(!item)return json({error:"The administrator PIN has not been initialized. Complete the one-time credential setup first."},503);
      if(item&&await verifyPin(pin,item.pin_salt,item.pin_hash))identity={id:item.admin_id};
    }
    if(!identity)return json({error:"That PIN could not be verified."},401);
    await service.rpc("auth_clear_attempt",{p_key:key});
    const token=await hmacJwt({iss:`${supabaseUrl}/auth/v1`,aud:"authenticated",iat:now,exp:expiresAt,sub:identity.id,role:"authenticated",app_metadata:role==="team"?{competition_role:"team",team_id:identity.id}:{competition_role:role}});
    return json({token,expires_at:expiresAt,team_name:identity.teamName??null});
  }catch(error){
    console.error("competition-api failure",error);
    return json({error:"The secure service is temporarily unavailable. Please try again."},500);
  }
});

async function configureCredentials(request:Request,body:Record<string,unknown>):Promise<Response>{
  const bootstrap=env("COMPETITION_BOOTSTRAP_SECRET");
  const supplied=request.headers.get("x-bootstrap-secret")??"";
  if(!matchesSecret(supplied,bootstrap))return json({error:"Setup authorization failed."},403);
  const adminPin=typeof body.adminPin==="string"?body.adminPin.trim():"";
  const pinMap=body.teamPins;
  if(adminPin.length<8||!pinMap||typeof pinMap!=="object")return json({error:"Provide an administrator PIN of at least 8 characters and all seven team PINs."},400);
  const {data:teams,error:teamError}=await service.from("teams").select("id,team_name");
  if(teamError)throw teamError;
  if((teams??[]).length!==7)return json({error:"The database must contain all seven teams before credential setup."},400);
  const entries=teams!.map(team=>({team,pin:(pinMap as Record<string,unknown>)[team.team_name]}));
  if(entries.some(item=>typeof item.pin!=="string"||(item.pin as string).trim().length<4||(item.pin as string).trim().length>64))return json({error:"Enter a unique PIN of at least 4 characters for every configured team."},400);
  const allPins=entries.map(item=>(item.pin as string).trim());
  if(new Set([...allPins,adminPin]).size!==8)return json({error:"Each team PIN and the administrator PIN must be unique."},400);
  const {data:claimed,error:claimError}=await service.rpc("claim_credential_setup");
  if(claimError)throw claimError;
  if(!claimed)return json({error:"Credentials have already been initialized. Reset the setup flag from the Supabase SQL Editor before reinitializing."},409);
  const hashCredential=async(pin:string)=>{const salt=randomSalt();return{pin_salt:encodeBase64Url(salt),pin_hash:await pinHash(pin,salt)};};
  const credentials=[];
  for(const {team,pin} of entries)credentials.push({team_id:team.id,...await hashCredential((pin as string).trim())});
  const admin={singleton:true,admin_id:crypto.randomUUID(),...await hashCredential(adminPin)};
  const {error:teamWriteError}=await service.from("team_credentials").upsert(credentials);
  if(teamWriteError)throw teamWriteError;
  const {error:adminWriteError}=await service.from("admin_credentials").upsert(admin);
  if(adminWriteError)throw adminWriteError;
  return json({message:"Team and administrator credentials initialized."});
}
