import { createServiceRouter, jsonBody, uploadFiles } from './http.mjs';
import path from 'node:path';
import { mkdirSync, existsSync, realpathSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { openStore, hash } from './store.mjs';
import { createAuth, verifyPassword, hashPassword, validateAccount } from './auth.mjs';
import { addMedia, mediaPath, publicMedia } from './media.mjs';
import { createInstagram, publicHTTPS } from './instagram.mjs';
import { createYouTube } from './youtube.mjs';
import { createDrive } from './drive.mjs';
import { createFacebook } from './facebook.mjs';
import { createNotifier } from './notify.mjs';
import { createInsights } from './insights.mjs';
import { createTikTok, cleanTiktokOptions } from './tiktok.mjs';
import { PLATFORMS, FORMATS, PLATFORM_NAMES, platformOf, prefixOf } from './platform.mjs';
import { createSanity } from './sanity.mjs';
import { createBlog } from './blog.mjs';
import { createAssistant, brandProfile, saveBrand, inspectContent, postingSuggestions } from './assistant.mjs';
import { composeDesign, registerImage } from './design.mjs';
import { knowledgeOverview, searchKnowledge, campaignReferences, exportKnowledge } from './knowledge.mjs';
import { postReadiness } from './readiness.mjs';
import { createMarketing } from './marketing.mjs';

const ROOT=path.resolve(/* turbopackIgnore: true */ process.env.PROJECT_ROOT||process.cwd());
export function createApp(options={}) {
 if(process.env.NODE_ENV==='production'&&process.env.ALLOW_LOCAL_PRODUCTION!=='true'&&!publicHTTPS(options.origin||process.env.APP_ORIGIN||''))throw new Error('Production APP_ORIGIN must use a valid public HTTPS address.');
 const store=openStore(options.dataDir||process.env.DATA_DIR||path.join(ROOT,'data'));
 const requireExistingOwner=options.requireExistingOwner??(process.env.REQUIRE_EXISTING_OWNER==='true'||process.env.NODE_ENV==='production');
 if(requireExistingOwner&&!store.get("SELECT id FROM users WHERE role='owner' LIMIT 1")){store.close();throw new Error('Owner account data has not been migrated. Import the internal data before running the production server.');}
 store.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS one_workspace_owner ON users(role) WHERE role='owner'");
 store.recover();
 const port=options.port||Number(process.env.PORT||3210);
 const origin=options.origin||process.env.APP_ORIGIN||`http://localhost:${port}`;
 const trusted=new Set([new URL(origin).origin,`http://localhost:${port}`,`http://127.0.0.1:${port}`]);
 const auth=createAuth(store,origin.startsWith('https:'));
 const getConfig=()=>{const c=store.secret('instagram.config',{});return{appId:process.env.INSTAGRAM_APP_ID||c.appId||'',appSecret:process.env.INSTAGRAM_APP_SECRET||c.appSecret||'',publicBase:process.env.PUBLIC_BASE_URL||c.publicBase||'',version:process.env.INSTAGRAM_API_VERSION||c.version||'v27.0'};};
 const instagram=createInstagram(store,getConfig,options.instagram||{});
 const youtube=createYouTube(store,()=>getConfig().publicBase,options.youtube||{});
 const facebook=createFacebook(store,getConfig,options.facebook||{});
 const notify=createNotifier(store,options.notify||{});let notifiedAt=0,insightsAt=0;const insights=createInsights(store,{instagram,facebook,youtube});
 const tiktok=createTikTok(store,()=>getConfig().publicBase,options.tiktok||{});
 // One publisher per platform; `manual` is Post now (allowed while the queue is paused).
 const publish=(item,manual=false)=>{const p=platformOf(item);return p==='youtube'?youtube.run(item.id,{manual}):p==='facebook'?facebook.run(item.id,signMedia,{manual}):p==='tiktok'?tiktok.run(item.id,signMedia,{manual}):instagram.run(item.id,signMedia,{manual});};
 const drive=createDrive(store,()=>getConfig().publicBase,options.drive||{});
 const sanity=createSanity(store,options.sanity||{});
 const blog=createBlog(store,sanity);
 const assistant=createAssistant(store,options.assistant||{});
 const marketing=createMarketing(store,{origin});
 const app=createServiceRouter();
 app.use((req,res,next)=>{
   const allowedHosts=new Set([...trusted].map(x=>new URL(x).host));const config=getConfig();for(const base of [config.publicBase,marketing.config().publicBase])if(base){try{allowedHosts.add(new URL(base).host);}catch{}}
   if(!allowedHosts.has(req.get('host')))return res.status(400).send('The application address is not recognized.');
   res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"});
   if(req.path.startsWith('/api/')||req.path.startsWith('/auth/'))res.set('Cache-Control','no-store');
   if(['POST','PUT','PATCH','DELETE'].includes(req.method)&&!['/tracking/collect','/tracking/webhook'].includes(req.path)){
     const requestOrigin=req.get('origin');let valid=trusted.has(requestOrigin);if(config.publicBase){try{valid ||= requestOrigin===new URL(config.publicBase).origin;}catch{}}
     if(marketing.config().publicBase){try{valid ||= requestOrigin===new URL(marketing.config().publicBase).origin;}catch{}}
     if(!valid)return res.status(403).json({error:'The request came from a page that is not allowed.'});
   }
   next();
 });
 app.use(jsonBody());
 app.options('/tracking/collect',(req,res)=>{if(!['https://vayora.id','https://www.vayora.id',new URL(origin).origin].includes(req.get('origin')))return res.sendStatus(403);res.set({'Access-Control-Allow-Origin':req.get('origin'),'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}).sendStatus(204);});
 app.post('/tracking/collect',(req,res)=>{const allowed=['https://vayora.id','https://www.vayora.id',new URL(origin).origin].includes(req.get('origin'));if(allowed)res.set({'Access-Control-Allow-Origin':req.get('origin'),'Vary':'Origin'});res.json(marketing.collect(req.body||{},{requestOrigin:req.get('origin'),ip:req.ip}));});
 app.post('/tracking/webhook',(req,res)=>{if(!marketing.validWebhook(req.get('x-vayora-event-key')))return res.status(401).json({error:'Invalid backend event key.'});res.json(marketing.collect(req.body||{},{webhook:true,ip:req.ip}));});
 app.get('/go/:id',(req,res)=>{const c=marketing.campaign(req.params.id);if(!/bot|crawler|spider|preview|facebookexternalhit/i.test(req.get('user-agent')||'')&&!/prefetch/i.test((req.get('purpose')||'')+(req.get('sec-purpose')||'')))marketing.recordClick(c.id,{isTest:req.query.test==='1'});res.set('Cache-Control','no-store').redirect(302,marketing.destination(c));});
 app.get('/tracking/test/:id',(req,res)=>{const c=marketing.campaign(req.params.id);res.set('Cache-Control','no-store').type('html').send(`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Uji tracking Vayora</title><style>body{font:16px/1.6 system-ui;background:#f4f7fa;color:#00285c;margin:0;padding:24px}main{max-width:560px;margin:8vh auto;background:#fff9e1;border-radius:24px;padding:28px}img{width:190px}button{font:inherit;padding:14px 18px;background:#ffb600;border:0;border-radius:10px;cursor:pointer;margin:6px 8px 6px 0}small{display:block;color:#526f94}a{color:#00285c}</style><script src="/tracking-test.js" defer></script></head><body><main data-campaign="${c.id}" data-site="${marketing.status().siteId}"><img src="/brand/logo.svg" alt="Vayora"><h1>Uji alur pengukuran</h1><p>Halaman ini mencatat data uji, terpisah dari hasil marketing utama. Tidak mengirim pesan WhatsApp atau formulir pelanggan.</p><button data-vayora-cta="demo_button" id="test-cta">Klik CTA uji</button><button id="test-demo">Catat demo uji</button><p id="test-result" role="status">Kunjungan uji dicatat saat halaman dibuka, jika browser mengizinkan pengukuran.</p><small>Pencatatan demo uji memerlukan login Social Studio pada browser ini.</small><p><a href="/#marketing">Kembali ke marketing</a></p></main></body></html>`);});
 const error=(message,status=400)=>Object.assign(new Error(message),{status});
 const userBody=req=>({name:req.body?.name,email:req.body?.email,password:req.body?.password});
 const sessionData=req=>({user:auth.publicUser(req.user),csrf:req.session.csrf});
 const idValid=id=>typeof id==='string'&&/^[A-Z][A-Z0-9_-]{0,23}$/.test(id);
 function requirePost(id){const item=store.post(id);if(!item||item.status==='deleted')throw error('Post not found.',404);return item;}
 function views(item){const media=item.mediaIds.map(id=>store.get('SELECT * FROM media WHERE id=?',id)).filter(Boolean).map(publicMedia);return{...item,media,readiness:postReadiness(store,item,instagram,youtube,{facebook,tiktok}),cover:item.coverId?publicMedia(store.get('SELECT * FROM media WHERE id=?',item.coverId)):null};}
 // YouTube allows 500 characters of tags in total; tags are plain phrases without <, > or commas.
 function youtubeTags(value){const list=(Array.isArray(value)?value:String(value||'').split(',')).map(t=>String(t).replace(/[<>,]/g,'').trim().slice(0,100)).filter(Boolean);const out=[];let total=0;for(const t of [...new Set(list)]){const cost=t.length+(t.includes(' ')?2:0)+(out.length?1:0);if(total+cost>500)break;out.push(t);total+=cost;}return out;}
 function mediaList(ids,format){if(!Array.isArray(ids)||!ids.length||ids.length>20||new Set(ids).size!==ids.length)throw error('Choose valid media and avoid duplicate files within one post.');const list=ids.map(id=>store.get('SELECT * FROM media WHERE id=?',String(id)));if(list.some(x=>!x))throw error('Some media was not found. Import those files again.');if(format==='Carousel'&&(list.length<2||list.some(x=>x.mime!=='image/jpeg')))throw error('A carousel requires 2–20 images.');if(format==='Reel'&&(list.length!==1||list[0].mime!=='video/mp4'))throw error('A Reel needs one MP4 video.');if(format==='Gambar'&&(list.length!==1||list[0].mime!=='image/jpeg'))throw error('An image post requires one image.');if(format==='Short'&&(list.length!==1||list[0].mime!=='video/mp4'))throw error('A YouTube Short needs one MP4 video.');if(format!=='Reel'&&format!=='Short'&&list.some(x=>x.width/x.height<.799||x.width/x.height>1.911))throw error('Post images must have an aspect ratio between 4:5 and 1.91:1.');return list;}
 function connectionBusy(){return store.get("SELECT id FROM posts WHERE status='processing'");}
 app.get('/health',(_req,res)=>res.json({status:'ok',application:'vayora-social-studio',version:'2.0.0',framework:'nextjs'}));
 app.get('/api/auth/status',(req,res)=>{const s=auth.session(req);res.json({setupRequired:!store.get('SELECT id FROM users LIMIT 1'),authenticated:!!s});});
 app.post('/api/auth/setup',auth.throttle,async(req,res)=>{
   if(store.get('SELECT id FROM users LIMIT 1'))throw error('The workspace already has an account. Please sign in.',409);
   validateAccount(userBody(req));const user=await auth.addUser(userBody(req),'owner');store.event(null,'Workspace created','Owner account created.','account',user.id);res.status(201).json(auth.begin(req,res,user));
 });
 app.post('/api/auth/login',auth.throttle,async(req,res)=>{
   const email=String(req.body?.email||'').trim().toLowerCase();const password=req.body?.password;
   if(typeof password!=='string'||password.length>128||email.length>254)throw error('Email or password is incorrect.',401);
   const user=store.get('SELECT * FROM users WHERE email=?',email);
   const fallback='00000000000000000000000000000000:'+Buffer.alloc(64).toString('hex');
   const valid=await verifyPassword(password,user?.password_hash||fallback);if(!valid||!user)throw error('Email or password is incorrect.',401);
   const previous=auth.session(req);if(previous)store.run('DELETE FROM sessions WHERE hash=?',previous.hash);
   res.json(auth.begin(req,res,user));
 });
 app.get('/api/invites/:token',(req,res)=>{const row=store.get('SELECT email,expires,used FROM invites WHERE hash=?',hash(req.params.token));if(!row||row.used||row.expires<Date.now())throw error('The invitation has already been used or has expired.',404);res.json({email:row.email});});
 app.post('/api/auth/accept-invite',auth.throttle,async(req,res)=>{
   const token=String(req.body?.token||'');const invite=store.get('SELECT * FROM invites WHERE hash=?',hash(token));if(!invite||invite.used||invite.expires<Date.now())throw error('The invitation is not valid.');
   const data={...userBody(req),email:invite.email};validateAccount(data);const passwordHash=await hashPassword(data.password);
   store.db.exec('BEGIN IMMEDIATE');try{const fresh=store.get('SELECT * FROM invites WHERE hash=?',hash(token));if(!fresh||fresh.used||fresh.expires<Date.now())throw error('The invitation is not valid.');const id=randomBytes(16).toString('hex');store.run('INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)',id,data.email.trim().toLowerCase(),data.name.trim(),passwordHash,['editor','admin'].includes(fresh.role)?fresh.role:'editor',new Date().toISOString());store.run('UPDATE invites SET used=1 WHERE hash=?',hash(token));store.db.exec('COMMIT');res.status(201).json(auth.begin(req,res,store.get('SELECT * FROM users WHERE id=?',id)));}catch(e){store.db.exec('ROLLBACK');throw e;}
 });
 // Callback outcomes are traced by code only (no query values, tokens or secrets) so `docker logs` shows where a connection stopped.
 // Google returns here after the owner approves YouTube access; outcomes are logged by code only.
 app.use('/auth',async(req,res,next)=>{const m=req.method==='GET'&&/^\/auth\/(tiktok|youtube|instagram)\/callback$/.exec(req.path);if(!m)return next();await next();if(res.statusCode<400)forgetHealth(m[1]);});
 app.get('/auth/tiktok/callback',async(req,res)=>{const s=auth.session(req);if(!s)return res.redirect('/?tiktok=login_required');try{if(!['owner','admin'].includes(s.role))throw error('Only a workspace admin can connect TikTok.',403);await tiktok.callback(req.query,s.user_id,s.hash);res.redirect('/?tiktok=connected#settings');}catch(e){console.warn('[tiktok callback]',e.code||e.status||'ERROR');store.event(null,'TikTok connection did not finish',e.message,'connection',s.user_id);res.redirect('/?tiktok=failed&reason='+encodeURIComponent(String(e.message||'').slice(0,200))+'#settings');}});
 app.get('/auth/youtube/callback',async(req,res)=>{const s=auth.session(req);if(drive.ownsState(req.query.state)){if(!s)return res.redirect('/?drive=login_required');try{if(!['owner','admin'].includes(s.role))throw error('Only a workspace admin can connect Google Drive.',403);await drive.callback(req.query,s.user_id,s.hash);return res.redirect('/?drive=connected#import');}catch(e){console.warn('[drive callback]',e.code||e.status||'ERROR');store.event(null,'Google Drive connection did not finish',e.message,'connection',s.user_id);return res.redirect('/?drive=failed#import');}}if(!s){console.warn('[youtube callback] LOGIN_REQUIRED');return res.redirect('/?youtube=login_required');}try{if(!['owner','admin'].includes(s.role))throw error('Only a workspace admin can connect YouTube.',403);await youtube.callback(req.query,s.user_id,s.hash);console.info('[youtube callback] CONNECTED');res.redirect('/?youtube=connected#settings');}catch(e){console.warn('[youtube callback]',e.code||e.status||'ERROR');store.event(null,'YouTube connection did not finish',e.message,'connection',s.user_id);res.redirect('/?youtube=failed#settings');}});
 app.get('/auth/facebook/callback',async(req,res)=>{const s=auth.session(req);if(!s)return res.redirect('/?facebook=login_required');try{if(!['owner','admin'].includes(s.role))throw error('Only a workspace admin can connect Facebook.',403);await facebook.callback(req.query,s.user_id,s.hash);res.redirect(facebook.status().choose?'/?facebook=choose#settings':'/?facebook=connected#settings');}catch(e){console.warn('[facebook callback]',e.code||e.status||'ERROR');store.event(null,'Facebook connection did not finish',e.message,'connection',s.user_id);facebook.noteFailure(e.message);res.redirect('/?facebook=failed&reason='+encodeURIComponent(String(e.message||'').slice(0,200))+'#settings');}});
 app.get('/auth/instagram/callback',async(req,res)=>{const s=auth.session(req);if(!s){console.warn('[instagram callback] LOGIN_REQUIRED');return res.redirect('/?instagram=login_required');}try{if(!['owner','admin'].includes(s.role))throw error('Only a workspace admin can connect Instagram.',403);await instagram.callback(req.query,s.user_id,s.hash);console.info('[instagram callback] CONNECTED');res.redirect('/?instagram=connected#settings');}catch(e){console.warn('[instagram callback]',e.code||e.status||'ERROR');store.event(null,'Instagram connection not completed',e.message,'connection',s.user_id);res.redirect('/?instagram=failed&reason='+encodeURIComponent(String(e.message||'').slice(0,200))+'#settings');}});
 app.use('/api',auth.requireUser);
 app.use('/api',(req,res,next)=>['POST','PUT','PATCH','DELETE'].includes(req.method)?auth.csrf(req,res,next):next());
 // Once a connection is changed or checked successfully, its old health result no longer applies; a new check replaces it.
 app.use('/api',async(req,res,next)=>{const m=req.method==='POST'&&/^\/api\/(instagram|facebook|youtube|tiktok)\/(connect|connect-token|token|config|disconnect|check)$/.exec(req.path);if(!m)return next();await next();if(res.statusCode<400)forgetHealth(m[1]);});
 app.get('/api/me',(req,res)=>res.json(sessionData(req)));
 app.get('/api/marketing',(req,res)=>res.json(marketing.overview({days:req.query.days,isTest:req.query.test==='1'})));
 app.get('/api/marketing/export',(req,res)=>{const d=marketing.overview({days:req.query.days,isTest:req.query.test==='1'}),cell=value=>'"'+String(value??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';const rows=[['campaign','content','channel','distribution','variant','linkClicks','visits','ctaClicks','demoRequests','dataMode'],...d.campaigns.map(c=>[c.name,c.post_id,c.channel,c.medium,c.variant,c.metrics.linkClicks,c.metrics.visits,c.metrics.ctaClicks,c.metrics.demoRequests,d.isTest?'test':'production'])];res.set('Content-Disposition','attachment; filename="vayora-marketing.csv"').type('text/csv').send('\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n'));});
 app.post('/api/marketing/performance/import',(req,res)=>{const rows=req.body?.rows;if(!Array.isArray(rows)||!rows.length||rows.length>100)throw error('An import requires 1–100 CSV rows.');store.db.exec('BEGIN IMMEDIATE');try{for(const [index,row]of rows.entries()){try{marketing.savePerformance(row,{source:'csv_import'});}catch(e){throw error('Row '+(index+1)+': '+e.message);}}store.db.exec('COMMIT');}catch(e){store.db.exec('ROLLBACK');throw e;}store.event(null,'Performance imported',rows.length+' observations from CSV.','change',req.user.id);res.json({imported:rows.length});});
 app.post('/api/marketing/config',auth.admin,(req,res)=>res.json(marketing.configure(req.body||{})));
 app.post('/api/marketing/webhook-key',auth.admin,(_req,res)=>res.json({key:marketing.rotateWebhook(),note:'Shown once. Store it in the website backend, not in a browser script.'}));
 app.post('/api/marketing/campaigns',(req,res)=>{const c=marketing.create(req.body||{});store.event(c.post_id,'Campaign created',c.name,'change',req.user.id);res.status(201).json(c);});
 app.post('/api/marketing/demo',(req,res)=>res.json(marketing.recordDemo(req.body||{})));
 app.post('/api/marketing/performance',(req,res)=>res.json(marketing.savePerformance(req.body||{})));
 app.get('/api/posts/:id/readiness',(req,res)=>res.json(postReadiness(store,requirePost(req.params.id),instagram,youtube,{facebook,tiktok})));
 app.get('/api/posts/:id/versions',(req,res)=>{requirePost(req.params.id);res.json({versions:store.all('SELECT * FROM post_versions WHERE post_id=? ORDER BY revision DESC LIMIT 50',req.params.id).map(v=>({...v,body:JSON.parse(v.body)}))});});
 app.post('/api/posts/:id/restore',(req,res)=>{const item=requirePost(req.params.id);if(['published','processing','uncertain'].includes(item.status)||item.job?.publishRequested||item.mediaId)throw error('The post is locked. Make a copy to change the material.',409);if(req.body?.revision!==item.revision)throw error('The post changed in another session. Reload before restoring.',409);const version=store.get('SELECT * FROM post_versions WHERE id=? AND post_id=?',String(req.body.versionId||''),item.id);if(!version)throw error('Post version not found.',404);const body=JSON.parse(version.body);mediaList(body.mediaIds,item.format);const restored=store.savePost({...item,...body,status:'draft',approved:false,approvedBy:null,approvedAt:null,scheduleAt:null,job:null,error:'',errorCode:''},item.revision,{reason:'restore',actor:req.user.id});store.event(item.id,'Version restored','Material restored to draft; the schedule and approval were removed.','change',req.user.id);res.json(views(restored));});
 app.get('/api/assistant',(_req,res)=>res.json({status:assistant.status(),brand:brandProfile(store)}));
 app.get('/api/assistant/knowledge',(req,res)=>{const query=String(req.query.q||'').slice(0,250),topic=String(req.query.topic||'').slice(0,80),status=String(req.query.status||'').slice(0,40);res.json({overview:knowledgeOverview(),facts:searchKnowledge({query,topic,status}),campaigns:campaignReferences(query)});});
 app.get('/api/assistant/knowledge/export',(_req,res)=>{res.set('Content-Disposition','attachment; filename="vayora-brand-knowledge.json"');res.json(exportKnowledge());});
 app.post('/api/assistant/config',auth.admin,(req,res)=>{const result=assistant.configure(req.body||{});store.event(null,'Settings updated','The API key is not shown again.','change',req.user.id);res.json(result);});
 app.get('/api/assistant/models',auth.admin,async(_req,res)=>res.json(await assistant.geminiModels()));
 app.post('/api/assistant/check',auth.admin,async(_req,res)=>res.json(await assistant.checkGemini()));
 app.post('/api/assistant/brand',auth.admin,(req,res)=>res.json(saveBrand(store,req.body||{})));
 app.post('/api/assistant/caption',async(req,res)=>res.json(await assistant.caption(req.body||{})));
  app.post('/api/assistant/draft',async(req,res)=>res.json(await assistant.draft(req.body||{})));
  app.post('/api/assistant/draft-all',async(req,res)=>res.json(await assistant.draftAll(req.body||{})));
 app.post('/api/assistant/audit',(req,res)=>{const original=requirePost(req.body?.postId);res.json(inspectContent({...original,caption:String(req.body.caption||'').slice(0,2400),alt:String(req.body.alt||'').slice(0,1000),category:String(req.body.category||original.category)},store.posts()));});
 app.get('/api/assistant/times',(req,res)=>{const postId=String(req.query.postId||''),hints=marketing.timeHints(store.post(postId)),result=postingSuggestions(store.posts(),{postId,preferredDate:String(req.query.date||''),trialSlots:hints});res.json({...result,...(hints.length?{basis:'observed',confidence:'Observed from recorded performance',note:'Suggestion based on input/CSV with at least three posts per time group on the same channel, format, organic distribution, and 48-hour window. Topics and audiences may still differ; test again, this is not a guarantee of the best time.'}:{} )});});
 app.post('/api/assistant/design',async(req,res)=>res.status(201).json({media:await composeDesign(store,req.body||{})}));
 app.post('/api/assistant/background',auth.admin,async(req,res)=>{const bytes=await assistant.background(req.body||{});res.status(201).json({media:await registerImage(store,bytes,'Vayora-latar-AI-'+Date.now()+'.png',{kind:'ai-background',brief:String(req.body.brief||'').slice(0,1200),model:assistant.status().imageModel})});});
 app.post('/api/auth/logout',(req,res)=>{store.run('DELETE FROM sessions WHERE hash=?',req.session.hash);res.clearCookie('vayora.sid',auth.cookieOptions);res.json({ok:true});});
 app.post('/api/auth/password',async(req,res)=>{if(!await verifyPassword(String(req.body?.currentPassword||''),store.get('SELECT password_hash FROM users WHERE id=?',req.user.id).password_hash))throw error('The current password is incorrect.',400);validateAccount({name:req.user.name,email:req.user.email,password:req.body?.password});const value=await hashPassword(req.body.password);store.run('UPDATE users SET password_hash=? WHERE id=?',value,req.user.id);store.run('DELETE FROM sessions WHERE user_id=? AND hash<>?',req.user.id,req.session.hash);store.event(null,'Password updated','Other sessions signed out.','account',req.user.id);res.json({ok:true});});
 app.get('/api/workspace',(req,res)=>res.json({posts:store.posts().map(views),events:store.all('SELECT * FROM events ORDER BY id DESC LIMIT 100'),settings:{paused:store.setting('paused',true),publishingEnabled:store.setting('publishingEnabled',false),notifyFailure:store.setting('notifyFailure',true),notifyReconnect:store.setting('notifyReconnect',true)},health:store.setting('health',{}),backup:store.setting('backup',null),insights:store.setting('insights',{}),notify:notify.status(),instagram:instagram.status(),sanity:sanity.status(),blog:blog.list(),youtube:youtube.status(),facebook:facebook.status(),tiktok:tiktok.status(),user:auth.publicUser(req.user)}));
 app.post('/api/workspace/settings',(req,res)=>{for(const key of ['paused','notifyFailure','notifyReconnect'])if(typeof req.body?.[key]==='boolean')store.set(key,req.body[key]);store.event(null,'Preferences updated','Workspace settings updated.','change',req.user.id);res.json({ok:true});});
 app.post('/api/workspace/publishing',auth.admin,(req,res)=>{if(typeof req.body?.enabled!=='boolean')throw error('Choose a publishing status.');if(req.body.enabled){const s=instagram.status();if(!s.connected||!s.publicUrlReady)throw error('Connect Instagram and set up public HTTPS first.');if(req.body.confirmation!=='AKTIFKAN')throw error('Type AKTIFKAN to enable live publishing.');}store.set('publishingEnabled',req.body.enabled);if(!req.body.enabled)store.set('paused',true);store.event(null,req.body.enabled?'Publikasi diaktifkan':'Publikasi dinonaktifkan','Settings changed by the owner.','connection',req.user.id);res.json({ok:true});});
 // Team members and pending invites. Admins manage editors; only the owner grants or removes admin access. An invite is
 // public as the first 16 characters of its hash. Removing a member ends their sessions at once; content they created or
 // approved stays and the history keeps their name.
 const teamView=()=>({users:store.all('SELECT id,email,name,role,created_at FROM users ORDER BY created_at'),invites:store.all('SELECT hash,email,expires,role FROM invites WHERE used=0 AND expires>? ORDER BY expires',Date.now()).map(i=>({id:i.hash.slice(0,16),email:i.email,role:i.role,expiresAt:new Date(i.expires).toISOString()}))});
 const mayManage=(actor,target)=>actor.role==='owner'?true:target.role==='editor'; // admins can only manage editors
 app.get('/api/team',auth.admin,(_req,res)=>res.json(teamView()));
 app.delete('/api/team/invites/:id',auth.admin,(req,res)=>{const id=String(req.params.id||'');if(!/^[a-f0-9]{16}$/.test(id))throw error('Invitation not found.',404);const row=store.get('SELECT hash,email,role FROM invites WHERE hash LIKE ? AND used=0',id+'%');if(!row)throw error('Invitation not found.',404);if(!mayManage(req.user,row))throw error('Only the owner can cancel an admin invitation.',403);store.run('DELETE FROM invites WHERE hash=?',row.hash);store.event(null,'Invitation cancelled',row.email,'change',req.user.id);res.json(teamView());});
 app.patch('/api/team/:id',auth.owner,(req,res)=>{const member=store.get('SELECT id,email,name,role FROM users WHERE id=?',String(req.params.id||''));if(!member)throw error('Member not found.',404);const role=req.body?.role;if(!['editor','admin'].includes(role))throw error('The role must be editor or admin.');if(member.role==='owner')throw error('The owner role cannot be changed.',409);if(member.id===req.user.id)throw error('You cannot change your own role.',409);if(member.role!==role){store.run('UPDATE users SET role=? WHERE id=?',role,member.id);store.event(null,'Team role changed',member.name+' · '+member.email+' · '+role,'change',req.user.id);}res.json(teamView());});
 // Ends every open session of a member (they must sign in again). The owner can do this for anyone, admins for editors.
 app.post('/api/team/:id/sign-out',auth.admin,(req,res)=>{const member=store.get('SELECT id,email,name,role FROM users WHERE id=?',String(req.params.id||''));if(!member)throw error('Member not found.',404);if(member.id===req.user.id)throw error('Use Sign out to end your own session.',409);if(!mayManage(req.user,member))throw error('Only the owner can sign out an admin.',403);const ended=store.run('DELETE FROM sessions WHERE user_id=?',member.id).changes;store.event(null,'Member signed out',member.name+' · '+member.email,'change',req.user.id);res.json({ended});});
 app.delete('/api/team/:id',auth.admin,(req,res)=>{const member=store.get('SELECT id,email,name,role FROM users WHERE id=?',String(req.params.id||''));if(!member)throw error('Member not found.',404);if(member.id===req.user.id)throw error('You cannot delete your own account.',409);if(!mayManage(req.user,member))throw error('Only the owner can remove an admin.',403);if(member.role==='owner'&&store.get("SELECT COUNT(*) AS n FROM users WHERE role='owner'").n<=1)throw error('The workspace must have at least one owner.',409);store.run('DELETE FROM sessions WHERE user_id=?',member.id);store.run('DELETE FROM users WHERE id=?',member.id);store.event(null,'Team member removed',member.name+' · '+member.email,'change',req.user.id);res.json(teamView());});
 app.post('/api/team/invites',auth.admin,(req,res)=>{const email=String(req.body?.email||'').trim().toLowerCase(),role=req.body?.role===undefined?'editor':req.body.role;if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)throw error('Invalid email address.');if(!['editor','admin'].includes(role))throw error('The role must be editor or admin.');if(role==='admin'&&req.user.role!=='owner')throw error('Only the owner can invite an admin.',403);if(store.get('SELECT id FROM users WHERE email=?',email))throw error('This email is already registered.');const token=randomBytes(32).toString('hex');store.run('INSERT INTO invites(hash,email,expires,created_by,role) VALUES(?,?,?,?,?)',hash(token),email,Date.now()+48*3600000,req.user.id,role);store.event(null,'Team invitation created',email+' · '+role,'change',req.user.id);res.status(201).json({url:`${origin}/?invite=${token}`,role,expiresAt:new Date(Date.now()+48*3600000).toISOString()});});
// Registered before /api/posts/:id so "deleted" is not read as a post id.
 app.get('/api/posts/deleted',(_req,res)=>{const since=Date.now()-30*86400000;res.json({items:store.all("SELECT id FROM posts WHERE status='deleted' ORDER BY updated_at DESC LIMIT 100").map(r=>store.post(r.id)).filter(p=>p&&(!p.deletedAt||Date.parse(p.deletedAt)>=since)).map(p=>({id:p.id,title:p.title,platform:platformOf(p),format:p.format,deletedAt:p.deletedAt||null}))});});
 app.get('/api/posts/:id',(req,res)=>res.json(views(requirePost(req.params.id))));
 app.post('/api/posts/:id/publish-now',async(req,res)=>{
   let item=requirePost(req.params.id);const b=req.body||{},s=instagram.status();
   if(!['draft','review','ready','scheduled','failed'].includes(item.status)||item.mediaId||item.job?.publishRequested)throw error('The post is locked or its outcome needs verification. Do not publish it again.',409);
   if(b.revision!==item.revision)throw error('This post changed in another session. Reload it before publishing.',409);
   if(b.approved!==true||b.confirmation!=='PUBLISH_NOW')throw error('Review the media and caption, then confirm Post now.');
   const platform=platformOf(item),fb=facebook.status(),tt=tiktok.status();
   const connected={instagram:s.connected&&s.publicUrlReady,youtube:youtube.status().connected,facebook:fb.connected&&fb.publicUrlReady,tiktok:tt.connected}[platform];
   if(!connected||!store.setting('publishingEnabled',false))throw error(`Connect ${PLATFORM_NAMES[platform]} and enable publishing in Settings before using Post now.`,422);
   if(!String(item.caption||'').trim()||item.caption.length>2200)throw error('Add a caption before publishing.');
   mediaList(item.mediaIds,item.format);
   const now=new Date().toISOString(),localNow=new Date(Date.now()+7*3600000).toISOString();item={...item,status:'scheduled',approved:true,approvedBy:req.user.id,approvedAt:now,scheduleAt:now,date:localNow.slice(0,10),time:localNow.slice(11,16),error:'',errorCode:''};
   item=store.savePost(item,b.revision);store.event(item.id,'Post now confirmed','Manual publishing started; the previous schedule was replaced. The rest of the queue was not continued.','change',req.user.id);
   const pending=publish(item,true);
   // run claims the record synchronously before its first network await.
   const started=store.post(item.id);if(started.status!=='processing'){await pending;throw error('Publishing did not start. Check the connection and the post status.',409);}
   void pending.catch(()=>{ /* Publication errors are persisted by the publisher; never retry blindly. */ });
   res.status(202).json(views(started));
 });
 app.post('/api/posts',(req,res)=>{const body={...(req.body||{})};if(!['Reel','Gambar','Carousel','Short'].includes(body.format))throw error('Invalid post format.');
   const platform=body.platform==null||body.platform===''?platformOf({format:body.format}):String(body.platform);if(!PLATFORMS.includes(platform)||!FORMATS[platform].includes(body.format))throw error('This format cannot be posted to '+(PLATFORM_NAMES[platform]||'that platform')+'.');
   // "Create post" sends no id: take the next free code for the format (deleted rows keep theirs, so codes are never reused).
   if(!body.id){const prefix=prefixOf({platform,format:body.format});let n=1;while(store.post(prefix+String(n).padStart(2,'0')))n++;body.id=prefix+String(n).padStart(2,'0');}
   if(!idValid(body.id))throw error('The post ID must consist of uppercase letters, numbers, hyphens, or underscores (at most 24 characters).');if(store.post(body.id))throw error('The post ID already exists.',409);mediaList(body.mediaIds,body.format);const tags=youtubeTags(body.tags);const group=/^G[a-f0-9]{4,12}$/.test(String(body.group||''))?String(body.group):'';const item={id:body.id,platform,...(group?{group}:{}),...(tags.length?{tags}:{}),...(['youtube','tiktok'].includes(platform)&&body.syntheticMedia===true?{syntheticMedia:true}:{}),title:String(body.title||'').trim().slice(0,180),format:body.format,caption:String(body.caption||'').slice(0,2200),alt:String(body.alt||'').slice(0,1000),category:String(body.category||'Operasional').slice(0,80),goal:String(body.goal||'Pengenalan brand').slice(0,80),mediaIds:body.mediaIds,coverId:null,coverTime:null,status:'draft',approved:false,date:body.date||'',time:body.time||'12:00'};if(!item.title)throw error('The post title is required.');const result=store.insertPost(item);store.event(item.id,'Post imported',item.title,'change',req.user.id);res.status(201).json(views(result));});
 // A fresh copy of the database for the owner to keep somewhere else. The encryption key is not included, so the saved
 // connection tokens in a downloaded copy cannot be read: after restoring it the platforms are reconnected.
 app.get('/api/backup/download',auth.owner,(_req,res)=>{const info=store.backup();res.set('Content-Disposition','attachment; filename="'+info.file+'"');res.set('Content-Type','application/octet-stream');res.sendFile(path.join(store.directory,'backups',info.file));});
 app.post('/api/backup',auth.admin,(_req,res)=>res.json({backup:store.backup()}));
 // Content that was deleted in the last 30 days can be brought back (as a draft, or as published when it was already online).
 app.post('/api/posts/:id/undelete',(req,res)=>{const item=store.post(req.params.id);if(!item||item.status!=='deleted')throw error('This content is not deleted.',404);const saved=store.savePost({...item,status:item.mediaId?'published':'draft',approved:false,approvedBy:null,approvedAt:null,scheduleAt:null,deletedAt:null,deletedBy:null},item.revision,{reason:'edit',actor:req.user.id});store.event(saved.id,'Content restored',saved.title,'change',req.user.id);res.json(views(saved));});
  // Schedules existing drafts at the given times so they post by themselves. The caller confirms that the content was reviewed
 // (`approved: true`); a post whose media, caption or format is not publishable is left as it is and reported.
 app.post('/api/posts/bulk-schedule',(req,res)=>{
   const b=req.body||{};if(b.approved!==true)throw error('Review the content and confirm it may go live before scheduling.');
   const items=(Array.isArray(b.items)?b.items:[]).slice(0,100);if(!items.length)throw error('Select at least one post.');
   const scheduled=[],skipped=[],usedNow=new Set();
   for(const row of items){
     const id=String(row?.id||''),item=store.post(id);
     if(!item||item.status==='deleted'){skipped.push({id,reason:'Not found.'});continue;}
     if(['published','processing','uncertain'].includes(item.status)||item.job?.publishRequested||item.mediaId){skipped.push({id,reason:'The post is locked.'});continue;}
     if(!/^\d{4}-\d{2}-\d{2}$/.test(String(row.date))||!/^\d{2}:\d{2}$/.test(String(row.time))){skipped.push({id,reason:'Choose a valid date and time.'});continue;}
     const date=new Date(`${row.date}T${row.time}:00+07:00`);
     if(!Number.isFinite(date.getTime())||date.getTime()<Date.now()+30000){skipped.push({id,reason:'The schedule must be at least 30 seconds in the future.'});continue;}
     const scheduleAt=date.toISOString();
     if(usedNow.has(scheduleAt)||store.get("SELECT id FROM posts WHERE schedule_at=? AND status='scheduled' AND id<>?",scheduleAt,id)){skipped.push({id,reason:'This time is already used by another post.'});continue;}
     const ready=postReadiness(store,{...item,approved:true},instagram,youtube,{facebook,tiktok});
     if(!ready.contentReady){skipped.push({id,reason:(ready.checks.find(c=>c.required&&!c.ok&&c.id!=='live'&&c.id!=='approval')?.detail)||'The content is not ready to publish.'});continue;}
     try{
       const saved=store.savePost({...item,status:'scheduled',approved:true,approvedBy:req.user.id,approvedAt:new Date().toISOString(),scheduleAt,date:row.date,time:row.time,error:'',errorCode:'',job:null},item.revision,{reason:'edit',actor:req.user.id});
       store.event(saved.id,'Schedule saved',saved.title,'change',req.user.id);usedNow.add(scheduleAt);scheduled.push(id);
     }catch(e){skipped.push({id,reason:e.message});}
   }
   res.json({scheduled,skipped});
 });
 // Move several posts back to Draft or to Needs review at once. "Ready" is deliberately not offered here: it needs a person to
 // review and approve each post's media and caption. Moving a scheduled post out of the queue cancels its schedule.
 app.post('/api/posts/bulk-status',(req,res)=>{
   const b=req.body||{};if(!['draft','review'].includes(b.status))throw error('Choose Draft or Needs review.');
   const ids=[...new Set(Array.isArray(b.ids)?b.ids.map(String):[])].slice(0,100);if(!ids.length)throw error('Select at least one post.');
   const changed=[],skipped=[];
   for(const id of ids){
     const item=store.post(id);
     if(!item||item.status==='deleted'){skipped.push({id,reason:'Not found.'});continue;}
     if(['published','processing','uncertain'].includes(item.status)||item.job?.publishRequested||item.mediaId){skipped.push({id,reason:'The post is locked.'});continue;}
     try{const saved=store.savePost({...item,status:b.status,approved:false,approvedBy:null,approvedAt:null,scheduleAt:null,error:'',errorCode:'',job:null},item.revision,{reason:'edit',actor:req.user.id});store.event(saved.id,'Post updated',saved.title,'change',req.user.id);changed.push(id);}
     catch(e){skipped.push({id,reason:e.message});}
   }
   res.json({changed,skipped});
 });
 app.put('/api/posts/:id',(req,res)=>{let item=requirePost(req.params.id);if(['published','processing','uncertain'].includes(item.status))throw error('The post is locked. Make a copy or check the publishing result first.',409);const b=req.body;if(b.revision!==item.revision)throw error('The post changed in another session. Reload it before saving.',409);if(!['draft','review','ready','scheduled'].includes(b.intent))throw error('Invalid save status.');const caption=String(b.caption||'');if(caption.length>2200)throw error('Caption must be at most 2,200 characters.');const alt=String(b.alt||'');if(alt.length>1000)throw error('Alt text must be at most 1,000 characters.');mediaList(b.mediaIds,item.format);if(b.coverId){const cover=store.get('SELECT * FROM media WHERE id=?',b.coverId);if(!cover||cover.mime!=='image/jpeg')throw error('The Reel cover must be a JPEG image.');}if(b.coverTime!=null&&(!Number.isFinite(b.coverTime)||b.coverTime<0||b.coverTime>900))throw error('Invalid cover position.');if(['ready','scheduled'].includes(b.intent)&&(!caption.trim()||b.approved!==true))throw error('Review the media and caption, then approve them before continuing.');
   let scheduleAt=null;if(b.intent==='scheduled'){if(!/^\d{4}-\d{2}-\d{2}$/.test(b.date)||!/^\d{2}:\d{2}$/.test(b.time))throw error('Choose a valid date and time.');const date=new Date(`${b.date}T${b.time}:00+07:00`);if(!Number.isFinite(date.getTime())||date.getTime()<Date.now()+30000)throw error('The schedule must be at least 30 seconds in the future.');scheduleAt=date.toISOString();if(store.get("SELECT id FROM posts WHERE schedule_at=? AND status='scheduled' AND id<>?",scheduleAt,item.id))throw error('This time is already used by another post. Choose a different time.');}
   item={...item,title:String(b.title||item.title).slice(0,180),caption,alt,mediaIds:b.mediaIds,category:String(b.category||item.category).slice(0,80),goal:String(b.goal||item.goal).slice(0,80),coverId:b.coverId||null,coverTime:b.coverTime??null,...(item.format==='Short'&&b.tags!==undefined?{tags:youtubeTags(b.tags)}:{}),...(item.platform==='tiktok'&&b.tiktok!==undefined?{tiktokOptions:cleanTiktokOptions(b.tiktok)}:{}),status:b.intent,approved:['ready','scheduled'].includes(b.intent),approvedBy:['ready','scheduled'].includes(b.intent)?req.user.id:null,approvedAt:['ready','scheduled'].includes(b.intent)?new Date().toISOString():null,scheduleAt,date:b.date||item.date,time:b.time||item.time,error:'',errorCode:'',job:null};item=store.savePost(item,b.revision,{reason:b.changeSource==='ai'?'ai':'edit',actor:req.user.id});store.event(item.id,b.intent==='scheduled'?'Schedule saved':b.intent==='ready'?'Post approved':'Post updated',item.title,'change',req.user.id);res.json(views(item));
 });
 // Delete removes content from Studio only (an Instagram post stays online). Content mid-publication or with an unconfirmed
 // result cannot be deleted; only the owner may remove published content. The revision guards against deleting stale edits.
 app.delete('/api/posts/:id',(req,res)=>{let item=requirePost(req.params.id);
   if(['processing','uncertain'].includes(item.status))throw error('Publishing is in progress or its result is unconfirmed. Check the result first.',409);
   if(item.status==='published'&&!auth.isAdmin(req.user.role))throw error('Only an admin can delete published content.',403);
   // The revision travels in the query: DELETE bodies are dropped by some clients and proxies.
   const revision=Number(req.query.revision);if(!Number.isInteger(revision)||revision!==item.revision)throw error('This content changed in another session. Reload before deleting.',409);
   const wasPublished=item.status==='published',wasScheduled=item.status==='scheduled';
   item={...item,status:'deleted',scheduleAt:null,approved:false,deletedAt:new Date().toISOString(),deletedBy:req.user.id};item=store.savePost(item,revision,{reason:'delete',actor:req.user.id});
   store.event(item.id,'Content deleted',item.title+(wasPublished?' · the published post stays online':wasScheduled?' · its schedule was cancelled':''),'change',req.user.id);
   res.json({ok:true,id:item.id});});
 // Calendar drag and drop: move a scheduled post to another day and keep its time of day (WIB).
 app.post('/api/posts/:id/reschedule',(req,res)=>{const item=requirePost(req.params.id),b=req.body||{};if(item.status!=='scheduled'||item.job?.publishRequested||item.mediaId)throw error('Only a scheduled post that has not started publishing can be moved.',409);if(b.revision!==item.revision)throw error('The post changed in another session. Reload it before saving.',409);if(!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date)))throw error('Choose a valid date.');const when=new Date(`${b.date}T${item.time}:00+07:00`);if(!Number.isFinite(when.getTime())||when.getTime()<Date.now()+30000)throw error('The schedule must be at least 30 seconds in the future.');const scheduleAt=when.toISOString();if(store.get("SELECT id FROM posts WHERE schedule_at=? AND status='scheduled' AND id<>?",scheduleAt,item.id))throw error('Another post is already scheduled at this time. Choose a different day.',409);const saved=store.savePost({...item,scheduleAt,date:b.date},item.revision,{reason:'edit',actor:req.user.id});store.event(saved.id,'Schedule moved',saved.title,'change',req.user.id);res.json(views(saved));});
 app.post('/api/posts/:id/cancel',(req,res)=>{let item=requirePost(req.params.id);if(item.status!=='scheduled')throw error('Only schedules that have not been processed can be canceled.',409);item.status='ready';item.scheduleAt=null;item=store.savePost(item);store.event(item.id,'Schedule canceled',item.title,'change',req.user.id);res.json(views(item));});
 app.post('/api/posts/:id/duplicate',(req,res)=>{const original=requirePost(req.params.id);const prefix=prefixOf(original);let n=1;while(store.post(prefix+String(n).padStart(2,'0')))n++;const item={...original,group:undefined,id:prefix+String(n).padStart(2,'0'),title:original.title+' · salinan',status:'draft',approved:false,approvedBy:null,approvedAt:null,scheduleAt:null,mediaId:null,permalink:null,publishedAt:null,job:null,error:'',errorCode:''};const result=store.insertPost(item);store.event(item.id,'Copy created','Copy of'+original.id,'change',req.user.id);res.status(201).json(views(result));});
 app.post('/api/posts/:id/retry',(req,res)=>{let item=requirePost(req.params.id);if(item.status!=='failed'||item.job?.publishRequested||item.mediaId)throw error('The publishing result must be confirmed before retrying.',409);item.status='ready';item.scheduleAt=null;item.job=null;item.error='';item=store.savePost(item);store.event(item.id,'Post ready to reschedule',item.title,'change',req.user.id);res.json(views(item));});
 app.post('/api/posts/:id/reconcile',async(req,res)=>{const item=requirePost(req.params.id);const p=platformOf(item);res.json(views(await (p==='youtube'?youtube.reconcile(item.id):p==='facebook'?facebook.reconcile(item.id):p==='tiktok'?tiktok.reconcile(item.id):instagram.reconcile(item.id))));});
 const temp=path.join(store.directory,'tmp');mkdirSync(temp,{recursive:true});const upload=uploadFiles(temp);
 app.post('/api/media',upload,async(req,res)=>{const files=req.files||[];if(!files.length)throw error('Choose JPG, PNG, WebP, or MP4.');const result=[];try{for(const file of files)result.push(await addMedia(store,file.path,file.originalname,file.mimetype,req.query.role==='cover'?'cover':'content'));}finally{await Promise.all(files.map(f=>unlink(f.path).catch(()=>{})));}res.status(201).json({media:result});});
 function signMedia(id,variant=''){const expires=Date.now()+3*3600000;const signature=createHmac('sha256',store.key).update(`${id}:${expires}:${variant}`).digest('hex');return `${getConfig().publicBase.replace(/\/$/,'')}/public/media/${id}?expires=${expires}&signature=${signature}${variant?'&variant='+variant:''}`;}
 app.get('/public/media/:id',(req,res)=>{const expires=Number(req.query.expires),signature=String(req.query.signature||''),variant=req.query.variant==='poster'?'poster':'';if(!Number.isSafeInteger(expires)||expires<Date.now()||expires>Date.now()+24*3600000||!/^[a-f0-9]{64}$/.test(signature))throw error('The media link is not valid.',403);const expected=createHmac('sha256',store.key).update(`${req.params.id}:${expires}:${variant}`).digest('hex');if(!timingSafeEqual(Buffer.from(expected),Buffer.from(signature)))throw error('The media link is not valid.',403);serveMedia(req,res,variant);});
 function serveMedia(req,res,variant){const media=store.get('SELECT * FROM media WHERE id=?',req.params.id);if(!media)throw error('Media not found.',404);res.type(variant==='poster'&&media.poster?'image/jpeg':media.mime);res.set('Cache-Control','private, max-age=60');res.sendFile(mediaPath(store,media,variant==='poster'));}
 app.get('/media/:id',auth.requireUser,(req,res)=>serveMedia(req,res,req.query.variant==='poster'?'poster':''));
 app.get('/api/instagram/status',(_req,res)=>res.json(instagram.status()));
 app.post('/api/instagram/config',auth.admin,(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);const b=req.body;const previous=store.secret('instagram.config',{});const appId=String(b.appId||'').trim();const secret=String(b.appSecret||previous.appSecret||'');const publicBase=String(b.publicBase||'').trim().replace(/\/$/,'');const version=String(b.version||'v27.0');if(appId&&!/^\d{5,40}$/.test(appId))throw error('Invalid App ID.');if(secret&&secret.length>300)throw error('Invalid App Secret.');if(publicBase&&!publicHTTPS(publicBase))throw error('Use a public HTTPS address without a username or password.');if(!/^v\d+\.\d+$/.test(version))throw error('Invalid API version.');store.setSecret('instagram.config',{appId,appSecret:secret,publicBase,version});store.set('publishingEnabled',false);store.set('paused',true);res.json(instagram.status());});
 app.post('/api/instagram/connect',auth.admin,(req,res)=>res.json({url:instagram.start(req.user.id,req.session.hash)}));
 // Quick connection with a pasted dashboard token. Switching to another account turns live publishing off and pauses the queue.
 app.post('/api/instagram/token',auth.admin,async(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);const previous=instagram.status().accountId;let result;try{result=await instagram.connectToken(req.body?.token,req.user.id,req.body?.accountId);}catch(e){if(!['TOKEN_REQUIRED','TOKEN_FORMAT'].includes(e.code))store.event(null,'Token connection did not succeed',e.message,'connection',req.user.id);console.warn('[instagram token]',e.code||e.status||'ERROR');throw e;}if(previous&&previous!==result.accountId){store.set('publishingEnabled',false);store.set('paused',true);store.event(null,'Instagram account changed','Publishing was turned off and the queue paused until the owner reviews it.','connection',req.user.id);}res.json(instagram.status());});
 app.post('/api/instagram/check',auth.admin,async(_req,res)=>res.json(await instagram.check()));
 // YouTube Shorts connection (owner only). Saving new credentials turns live publishing off, like the Instagram config.
 // Google Drive as an import source (admins only, like the Import page itself).
 app.get('/api/drive/status',auth.admin,(_req,res)=>res.json(drive.status()));
 app.post('/api/drive/connect',auth.admin,(req,res)=>res.json({url:drive.start(req.user.id,req.session.hash)}));
 app.post('/api/drive/disconnect',auth.admin,(req,res)=>{drive.disconnect();store.event(null,'Google Drive disconnected','','connection',req.user.id);res.json(drive.status());});
 app.get('/api/drive/list',auth.admin,async(req,res)=>res.json(await drive.list(req.query.folder,req.query.pageToken)));
 app.get('/api/drive/walk',auth.admin,async(req,res)=>res.json(await drive.walk(req.query.folder)));
 app.get('/api/drive/file/:id',auth.admin,async(req,res)=>{const file=await drive.open(req.params.id);if(file.kind!=='text')throw error('Only text files are sent to the browser.',415);res.type(file.mime||'application/octet-stream').set('Cache-Control','no-store').send(file.response.body);});
 app.post('/api/drive/import',auth.admin,async(req,res)=>res.status(201).json({media:[await drive.importMedia(req.body?.fileId,req.body?.role)]}));
 // Facebook Page (admins). The token is a Page token, or a user token that manages the Page.
 app.post('/api/facebook/connect-token',auth.admin,async(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);res.json(await facebook.connectToken(req.body?.token,req.user.id,req.body?.pageId));});
 app.post('/api/facebook/config',auth.admin,(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);const b=req.body||{};res.json(facebook.saveConfig({appId:b.appId,appSecret:b.appSecret,pageId:b.pageId}));});
 app.post('/api/facebook/connect',auth.admin,(req,res)=>res.json({url:facebook.start(req.user.id,req.session.hash)}));
 app.post('/api/facebook/pick-page',auth.admin,async(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);res.json(await facebook.pickPage(req.body?.pageId,req.user.id));});
 app.post('/api/facebook/diagnose',auth.admin,async(_req,res)=>res.json(await facebook.diagnose()));
 app.post('/api/youtube/diagnose',auth.admin,async(_req,res)=>res.json(await youtube.diagnose()));
 app.post('/api/instagram/diagnose',auth.admin,async(_req,res)=>res.json(await instagram.diagnose()));
 app.post('/api/tiktok/diagnose',auth.admin,async(_req,res)=>res.json(await tiktok.diagnose()));
 app.post('/api/facebook/check',auth.admin,async(_req,res)=>res.json(await facebook.check()));
 app.post('/api/facebook/disconnect',auth.admin,(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);facebook.disconnect();store.event(null,'Facebook disconnected','','connection',req.user.id);res.json(facebook.status());});
 // TikTok (admins): app credentials and posting choices, OAuth connection, check and disconnect.
 app.post('/api/tiktok/config',auth.admin,(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);const b=req.body||{};res.json(tiktok.saveConfig({clientKey:b.clientKey,clientSecret:b.clientSecret,privacy:b.privacy,brandOrganic:b.brandOrganic,mode:b.mode}));});
 app.post('/api/tiktok/connect',auth.admin,(req,res)=>res.json({url:tiktok.start(req.user.id,req.session.hash)}));
 app.post('/api/tiktok/check',auth.admin,async(_req,res)=>res.json(await tiktok.check()));
 app.post('/api/tiktok/disconnect',auth.admin,(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);tiktok.disconnect();store.event(null,'TikTok disconnected','','connection',req.user.id);res.json(tiktok.status());});
 app.get('/api/youtube/status',(_req,res)=>res.json(youtube.status()));
 app.post('/api/youtube/config',auth.admin,(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);const b=req.body||{};const credentialsChanged=String(b.clientId||'').trim()!==youtube.config().clientId||!!String(b.clientSecret||'').trim();const result=youtube.saveConfig(b);if(credentialsChanged){store.set('publishingEnabled',false);store.set('paused',true);}res.json(result);});
 app.post('/api/youtube/connect',auth.admin,(req,res)=>res.json({url:youtube.start(req.user.id,req.session.hash)}));
 app.post('/api/youtube/check',auth.admin,async(_req,res)=>res.json(await youtube.check()));
 app.post('/api/youtube/disconnect',auth.admin,(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);youtube.disconnect();store.event(null,'YouTube disconnected','The channel is no longer connected.','connection',req.user.id);res.json({ok:true});});
 app.post('/api/instagram/disconnect',auth.admin,(req,res)=>{if(connectionBusy())throw error('Wait for the publishing in progress to finish.',409);store.run("DELETE FROM settings WHERE key='instagram.connection'");store.set('publishingEnabled',false);store.set('paused',true);store.event(null,'Instagram disconnected','Publikasi dinonaktifkan.','connection',req.user.id);res.json({ok:true});});
 // Blog articles published to Sanity.io. Connection settings are owner only; writing and scheduling is open to editors.
 app.get('/api/sanity/status',(_req,res)=>res.json(sanity.status()));
 app.post('/api/sanity/config',auth.admin,(req,res)=>{const result=sanity.configure(req.body||{});store.event(null,'Sanity connection updated','The token is not shown again.','connection',req.user.id);res.json(result);});
 app.post('/api/sanity/check',auth.admin,async(_req,res)=>res.json(await sanity.check()));
 app.get('/api/blog',(_req,res)=>res.json({articles:blog.list()}));
 app.post('/api/blog/image',async(req,res)=>res.status(201).json({media:await assistant.heroImage(req.body||{})}));
 app.post('/api/blog/draft',async(req,res)=>res.json(await assistant.article({...(req.body||{}),examples:blog.examples()})));
 app.post('/api/blog/sync',async(req,res)=>res.json(await blog.sync({force:req.body?.force===true})));
 app.get('/api/blog/:id',(req,res)=>res.json(blog.get(req.params.id)));
 app.post('/api/blog',(req,res)=>res.status(201).json(blog.create(req.body||{},req.user.id)));
 app.put('/api/blog/:id',(req,res)=>res.json(blog.update(req.params.id,req.body||{},req.user.id)));
 app.delete('/api/blog/:id',(req,res)=>{const a=blog.get(req.params.id);if(a.status==='published'&&!auth.isAdmin(req.user.role))throw error('Only an admin can delete articles that have been published.',403);blog.remove(req.params.id,req.user.id);res.json({ok:true});});
 app.post('/api/blog/:id/publish',async(req,res)=>{if(!sanity.status().configured)throw error('Connect Sanity in Settings first.',422);if(!store.setting('publishingEnabled',false))throw error('Turn on live publishing in Settings first.',409);if(req.body?.approved!==true)throw error('Review the article and approve it before publishing.');res.json(await blog.run(req.params.id,{user:req.user.id}));});
 app.post('/api/notify/config',auth.admin,(req,res)=>res.json({notify:notify.configure(req.body||{})}));
 app.post('/api/notify/test',auth.admin,async(_req,res)=>{await notify.send('✅ Vayora Studio: notifikasi berhasil tersambung.');res.json({ok:true});});
 app.post('/api/health/check',auth.admin,async(_req,res)=>res.json({health:await runHealth()}));
 app.use('/api',(_req,res)=>res.status(404).json({error:'Feature not found.'}));
 app.use((err,_req,res,_next)=>{const status=Number(err.status)|| (err.code?.startsWith('SQLITE_CONSTRAINT')?409:err.code?.startsWith('LIMIT_')?400:500);res.status(status).json({error:status===500?'A server problem occurred. Try again or check the application log.':err.message});if(status===500)console.error('[server]',err.name,err.code||'',String(err.message).slice(0,160));});
 let working=false,closed=false;
 // Connection health: ask every connected platform to prove its token still works, so a block or expiry shows up as an alert
 // before a scheduled post fails. Results live in the "health" setting: {platform:{ok,error,checkedAt}}.
 const HEALTH_EVERY=6*3600000;let checking=false;
 function forgetHealth(name){const now=store.setting('health',{});if(now&&now[name]){const {[name]:_,...rest}=now;store.set('health',rest);}}
 async function runHealth(){if(checking)return store.setting('health',{});checking=true;try{const next={};const targets={instagram,facebook,youtube,tiktok};for(const[name,service]of Object.entries(targets)){let st;try{st=service.status();}catch{continue;}if(!st?.connected){if(st?.error)next[name]={ok:false,error:String(st.error).slice(0,300),checkedAt:new Date().toISOString()};continue;}try{await service.check();next[name]={ok:true,error:'',checkedAt:new Date().toISOString()};}catch(e){next[name]={ok:false,error:String(e.message||'Connection check failed.').slice(0,300),checkedAt:new Date().toISOString()};}}store.set('health',next);store.set('healthCheckedAt',Date.now());return next;}finally{checking=false;}}
 async function tick(){if(working)return;working=true;try{
   // Keep the Instagram token alive even while the queue is paused or publishing is off; publish nothing in that state.
   // Renew the Instagram token in every state; it used to run only while publishing was off, so a live workspace let it lapse after 60 days.
   try{await instagram.refresh();}catch(e){console.warn('[instagram refresh]',e.code||e.status||'ERROR');}
   if(store.setting('paused',true)||!store.setting('publishingEnabled',false))return;
   for(const item of store.posts().filter(x=>x.status==='scheduled'&&x.scheduleAt&&Date.parse(x.scheduleAt)<Date.now()-300000)){item.status='failed';item.error='The schedule was missed by more than five minutes. Set a new schedule.';item.errorCode='OVERDUE';store.savePost(item);store.event(item.id,'Schedule missed',item.error,'failed');}const due=store.posts().find(x=>x.status==='scheduled'&&Date.parse(x.scheduleAt)<=Date.now());if(due)await publish(due);else await instagram.refresh();await tiktok.followUp();await blog.tickDue();}catch(e){if(!['NOT_CONNECTED','PAUSED','PUBLIC_URL_REQUIRED'].includes(e.code))console.error('[scheduler]',e.code||'error');}finally{try{if(Date.now()-store.setting('healthCheckedAt',0)>HEALTH_EVERY)await runHealth();}catch{}try{if(options.scheduler!==false&&Date.now()-insightsAt>600000){insightsAt=Date.now();await insights.refresh();}}catch{}try{if(options.scheduler!==false&&Date.now()-notifiedAt>60000){notifiedAt=Date.now();await notify.scan({statuses:{instagram:instagram.status(),facebook:facebook.status()}});}}catch{}try{if(options.scheduler!==false&&store.setting('backup',null)?.at?.slice(0,10)!==new Date().toISOString().slice(0,10))store.backup();}catch(e){console.error('[backup]',e.message);}working=false;}}
 const timer=options.scheduler===false?null:setInterval(()=>void tick(),15000);timer?.unref();
 return {app,store,instagram,youtube,facebook,tiktok,sanity,blog,auth,notify,insights,tick,runHealth,signMedia,close(){if(closed)return;closed=true;if(timer)clearInterval(timer);store.close();}};
}
