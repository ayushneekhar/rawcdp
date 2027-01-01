#!/usr/bin/env node
var __esm=(fn,res,err)=>()=>{if(fn)try{res=fn(fn=0)}catch(e){err=[e]}if(err)throw err[0];return res};import{closeSync,constants as constants2,fstatSync,lstatSync,mkdirSync,openSync,readFileSync,realpathSync}from"node:fs";import{platform as platform2,tmpdir}from"node:os";import{dirname,resolve,sep}from"node:path";function resolveCanonicalDir(dir){try{return realpathSync(resolve(dir))}catch{return null}}function isPathInsideDirs(canonicalPath,canonicalDirs){return canonicalDirs.some((dir)=>canonicalPath===dir||canonicalPath.startsWith(dir.endsWith(sep)?dir:`${dir}${sep}`))}function readSandboxedSecretFile(secretFile,allowlistedDirs){if(!secretFile||typeof secretFile!=="string"||secretFile.includes("\x00"))throw new SecretSandboxError("invalid file path");let candidate=resolve(secretFile),lst;try{lst=lstatSync(candidate)}catch{throw new SecretSandboxError(`file not accessible: ${secretFile}`)}if(lst.isSymbolicLink())throw new SecretSandboxError("symlinks are strictly forbidden for secret_file");if(!lst.isFile())throw new SecretSandboxError("secret_file must be a regular file");let canonicalPath;try{canonicalPath=realpathSync(candidate)}catch{throw new SecretSandboxError("failed to resolve canonical path")}let canonicalAllowed=allowlistedDirs.map(resolveCanonicalDir).filter((d)=>Boolean(d));if(!isPathInsideDirs(canonicalPath,canonicalAllowed))throw new SecretSandboxError(`path is outside allowlisted ephemeral directories (${allowlistedDirs.join(", ")})`);let openFlags=constants2.O_RDONLY|(typeof constants2.O_NOFOLLOW==="number"?constants2.O_NOFOLLOW:0),fd;try{fd=openSync(candidate,openFlags)}catch(err){let code=err.code;if(code==="ELOOP")throw new SecretSandboxError("symlinks are strictly forbidden for secret_file");throw new SecretSandboxError(`cannot open secret_file: ${code??"error"}`)}try{let fst=fstatSync(fd);if(!fst.isFile())throw new SecretSandboxError("secret_file must be a regular file");if(fst.size===0)throw new SecretSandboxError("secret_file is empty");if(fst.size>MAX_SECRET_BYTES)throw new SecretSandboxError(`secret_file exceeds ${MAX_SECRET_BYTES} bytes limit`);if(platform2()!=="win32"&&typeof process.getuid==="function"){if(fst.uid!==process.getuid())throw new SecretSandboxError("secret_file is not owned by the current user");if((fst.mode&63)!==0)throw new SecretSandboxError(`secret_file has overly permissive permissions (mode 0${(fst.mode&511).toString(8)}); require 0600 or 0400`)}let stripped=readFileSync(fd,"utf8").replace(/[\r\n]+$/,"");if(stripped.length===0)throw new SecretSandboxError("secret_file contains only whitespace/newlines");return stripped}finally{try{closeSync(fd)}catch{}}}function validateOutputPath(filePath,allowedDirs){if(!filePath||typeof filePath!=="string"||filePath.includes("\x00"))throw Error("Invalid save_to path");let abs=resolve(filePath),parent=dirname(abs),extra=(process.env.RAWCDP_OUTPUT_DIRS??"").split(platform2()==="win32"?";":":").filter(Boolean),roots=[...new Set([...allowedDirs,tmpdir(),"/tmp",...extra])],canonicalRoots=roots.map((r)=>{try{mkdirSync(resolve(r),{recursive:!0})}catch{}return resolveCanonicalDir(r)}).filter((d)=>Boolean(d));try{if(lstatSync(abs).isSymbolicLink())throw Error("save_to target cannot be a symbolic link")}catch(err){if(err.code!=="ENOENT")throw err}let canonicalParent;try{canonicalParent=realpathSync(parent)}catch{let probe=parent;while(probe!==dirname(probe))try{canonicalParent=realpathSync(probe);break}catch{probe=dirname(probe)}canonicalParent=canonicalParent??resolve(parent)}if(!isPathInsideDirs(canonicalParent,canonicalRoots))throw Error(`save_to path "${filePath}" is outside allowed output directories (${roots.join(", ")})`);return mkdirSync(parent,{recursive:!0}),abs}function assertSafeNavigationUrl(rawUrl){let trimmed=rawUrl.trim();if(!trimmed)throw Error("Navigation URL cannot be empty");let parsed;try{parsed=new URL(trimmed)}catch{throw Error(`Invalid navigation URL: "${rawUrl}"`)}if(!ALLOWED_NAV_PROTOCOLS.has(parsed.protocol))throw Error(`Blocked unsafe navigation protocol "${parsed.protocol}" (allowed: http, https, about:blank, data)`);if(parsed.protocol==="about:"&&parsed.href!=="about:blank")throw Error(`Blocked unsafe about: URL "${rawUrl}" (only about:blank is allowed)`);return parsed.href}function safeCompileRegex(pattern,flags="i"){if(pattern.length>MAX_REGEX_LEN)throw Error(`Regex pattern exceeds maximum length of ${MAX_REGEX_LEN} characters`);if(/\([^)]*[+*][^)]*\)[+*{]/.test(pattern))throw Error(`Rejected potentially catastrophic nested-quantifier regex: "${pattern}"`);try{return new RegExp(pattern,flags)}catch(err){throw Error(`Invalid regex pattern "${pattern}": ${err instanceof Error?err.message:String(err)}`)}}class SecretRedactor{secrets=new Set;add(secret){if(!secret||secret.length<2)return;if(this.secrets.size>=32){let oldest=this.secrets.values().next().value;if(oldest)this.secrets.delete(oldest)}this.secrets.add(secret);try{let encoded=encodeURIComponent(secret);if(encoded!==secret)this.secrets.add(encoded)}catch{}try{let jsonEscaped=JSON.stringify(secret).slice(1,-1);if(jsonEscaped!==secret)this.secrets.add(jsonEscaped)}catch{}}get hasSecrets(){return this.secrets.size>0}redact(text){if(this.secrets.size===0||!text)return text;let out=text;for(let s of this.secrets)if(out.includes(s))out=out.split(s).join("[REDACTED_SECRET]");return out}clear(){this.secrets.clear()}}var MAX_SECRET_BYTES=4096,MAX_REGEX_LEN=256,SecretSandboxError,ALLOWED_NAV_PROTOCOLS;var init_secret=__esm(()=>{SecretSandboxError=class SecretSandboxError extends Error{constructor(message){super(`Secret file rejected by sandbox: ${message}`);this.name="SecretSandboxError"}};ALLOWED_NAV_PROTOCOLS=new Set(["http:","https:","about:","data:"])});import{platform as platform3}from"node:os";function sleep(ms){return new Promise((r)=>setTimeout(r,ms))}function randBetween(min,max){return min+Math.random()*(max-min)}function jitterPointInRect(box){let padX=Math.min(box.width*0.25,12),padY=Math.min(box.height*0.25,8),minX=box.x+padX,maxX=box.x+Math.max(padX,box.width-padX),minY=box.y+padY,maxY=box.y+Math.max(padY,box.height-padY);return{x:Math.round(randBetween(minX,maxX)),y:Math.round(randBetween(minY,maxY))}}async function dispatchClick(session,x,y,opts={}){let button=opts.button??"left",buttonsMask=button==="left"?1:button==="right"?2:4,px=opts.jitter?Math.round(x+randBetween(-1.5,1.5)):Math.round(x),py=opts.jitter?Math.round(y+randBetween(-1.5,1.5)):Math.round(y);await session.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:px,y:py,button:"none",buttons:0}),await sleep(Math.round(randBetween(15,38)));let clicks=opts.double?2:1;for(let i=1;i<=clicks;i++)if(await session.send("Input.dispatchMouseEvent",{type:"mousePressed",x:px,y:py,button,buttons:buttonsMask,clickCount:i}),await sleep(Math.round(randBetween(18,46))),await session.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:px,y:py,button,buttons:0,clickCount:i}),i<clicks)await sleep(Math.round(randBetween(25,55)));return{x:px,y:py}}async function dispatchHover(session,x,y){await session.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:Math.round(x),y:Math.round(y),button:"none",buttons:0})}async function dispatchDrag(session,from,to,steps=10){let n=Math.max(2,Math.min(steps,60));await session.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:Math.round(from.x),y:Math.round(from.y),button:"none",buttons:0}),await sleep(20),await session.send("Input.dispatchMouseEvent",{type:"mousePressed",x:Math.round(from.x),y:Math.round(from.y),button:"left",buttons:1,clickCount:1}),await sleep(25);for(let i=1;i<=n;i++){let t=i/n,cx=Math.round(from.x+(to.x-from.x)*t),cy=Math.round(from.y+(to.y-from.y)*t);await session.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:cx,y:cy,button:"left",buttons:1}),await sleep(14)}await session.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:Math.round(to.x),y:Math.round(to.y),button:"left",buttons:0,clickCount:1})}async function dispatchWheel(session,x,y,deltaX,deltaY){await session.send("Input.dispatchMouseEvent",{type:"mouseWheel",x:Math.round(x),y:Math.round(y),deltaX,deltaY})}function parseKeyModifiers(input){if(input===void 0||input===null)return 0;if(typeof input==="number")return Number.isFinite(input)?Math.max(0,Math.min(15,Math.trunc(input))):0;if(Array.isArray(input)){let bits=0;for(let name of input){if(typeof name!=="string")continue;let bit=MODIFIER_BITS[name.trim().toLowerCase()];if(bit)bits|=bit}return bits}let bits=0;if(input.alt)bits|=1;if(input.ctrl||input.control)bits|=2;if(input.meta)bits|=4;if(input.shift)bits|=8;return bits}function resolveKeySpec(keyToken){let printable=US_CHAR_MAP.get(keyToken);if(printable)return printable;let lower=keyToken.toLowerCase(),mapped=KEY_MAP[lower];if(mapped)return mapped;if(/^f([1-9]|1[0-2])$/i.test(keyToken)){let n=Number.parseInt(keyToken.slice(1),10);return{key:`F${n}`,code:`F${n}`,keyCode:111+n}}if([...keyToken].length===1)return{key:keyToken,code:"",keyCode:0,text:keyToken};return{key:keyToken,code:keyToken,keyCode:0}}function needsTextInsertion(spec){return spec.keyCode===0&&spec.text!==void 0}async function dispatchKeyPress(session,combo){let parts=combo.split("+").map((p)=>p.trim()).filter(Boolean),modifiers=0,mainToken=combo;if(parts.length>1){mainToken=parts[parts.length-1];for(let i=0;i<parts.length-1;i++){let bit=MODIFIER_BITS[parts[i].toLowerCase()];if(bit)modifiers|=bit}}let spec=resolveKeySpec(mainToken);if(modifiers===0&&needsTextInsertion(spec)){await session.send("Input.insertText",{text:spec.text});return}if(parts.length<=1&&spec.shift)modifiers|=MODIFIER_BITS.shift;let sendText=modifiers===0||modifiers===8?spec.text:void 0;await session.send("Input.dispatchKeyEvent",{type:sendText?"keyDown":"rawKeyDown",modifiers,key:spec.key,code:spec.code,windowsVirtualKeyCode:spec.keyCode,nativeVirtualKeyCode:spec.keyCode,text:sendText,unmodifiedText:sendText}),await sleep(Math.round(randBetween(12,26))),await session.send("Input.dispatchKeyEvent",{type:"keyUp",modifiers,key:spec.key,code:spec.code,windowsVirtualKeyCode:spec.keyCode,nativeVirtualKeyCode:spec.keyCode})}async function dispatchRemoteKey(session,keyInput,opts={}){let parts=keyInput.includes("+")&&keyInput.length>1?keyInput.split("+").map((p)=>p.trim()).filter(Boolean):[keyInput],modifiers=parseKeyModifiers(opts.modifiers),mainToken=keyInput;if(parts.length>1){mainToken=parts[parts.length-1];for(let i=0;i<parts.length-1;i++){let bit=MODIFIER_BITS[parts[i].toLowerCase()];if(bit)modifiers|=bit}}let spec=resolveKeySpec(mainToken);if(modifiers===0&&needsTextInsertion(spec)){await session.send("Input.insertText",{text:spec.text});return}if(parts.length<=1&&opts.modifiers===void 0&&spec.shift)modifiers|=MODIFIER_BITS.shift;let code=opts.code||spec.code,sendText=modifiers===0||modifiers===8?spec.text:void 0,downParams={type:"keyDown",modifiers,key:spec.key,code,windowsVirtualKeyCode:spec.keyCode,nativeVirtualKeyCode:spec.keyCode};if(sendText!==void 0)downParams.text=sendText,downParams.unmodifiedText=sendText;await session.send("Input.dispatchKeyEvent",downParams),await session.send("Input.dispatchKeyEvent",{type:"keyUp",modifiers,key:spec.key,code,windowsVirtualKeyCode:spec.keyCode,nativeVirtualKeyCode:spec.keyCode})}async function clearFocusedInput(session){let selectAllCombo=platform3()==="darwin"?"Meta+a":"Control+a";await dispatchKeyPress(session,selectAllCombo),await sleep(15),await dispatchKeyPress(session,"Backspace"),await sleep(15)}async function dispatchTypeText(session,text,opts={}){if(!opts.keystrokes){await session.send("Input.insertText",{text});return}for(let ch of text.replace(/\r\n?/g,`
`)){if(ch===`
`){await dispatchKeyPress(session,"Enter");continue}let spec=US_CHAR_MAP.get(ch);if(!spec)await session.send("Input.insertText",{text:ch});else{let keyParams={modifiers:spec.shift?MODIFIER_BITS.shift:0,key:spec.key,code:spec.code,windowsVirtualKeyCode:spec.keyCode,nativeVirtualKeyCode:spec.keyCode};await session.send("Input.dispatchKeyEvent",{type:"keyDown",...keyParams,text:ch,unmodifiedText:ch}),await session.send("Input.dispatchKeyEvent",{type:"keyUp",...keyParams})}await sleep(Math.round(randBetween(14,38)))}}var KEY_MAP,US_SYMBOL_KEYS,US_CHAR_MAP,MODIFIER_BITS;var init_input=__esm(()=>{KEY_MAP={enter:{key:"Enter",code:"Enter",keyCode:13,text:"\r"},return:{key:"Enter",code:"Enter",keyCode:13,text:"\r"},tab:{key:"Tab",code:"Tab",keyCode:9},escape:{key:"Escape",code:"Escape",keyCode:27},esc:{key:"Escape",code:"Escape",keyCode:27},backspace:{key:"Backspace",code:"Backspace",keyCode:8},delete:{key:"Delete",code:"Delete",keyCode:46},space:{key:" ",code:"Space",keyCode:32,text:" "},arrowup:{key:"ArrowUp",code:"ArrowUp",keyCode:38},up:{key:"ArrowUp",code:"ArrowUp",keyCode:38},arrowdown:{key:"ArrowDown",code:"ArrowDown",keyCode:40},down:{key:"ArrowDown",code:"ArrowDown",keyCode:40},arrowleft:{key:"ArrowLeft",code:"ArrowLeft",keyCode:37},left:{key:"ArrowLeft",code:"ArrowLeft",keyCode:37},arrowright:{key:"ArrowRight",code:"ArrowRight",keyCode:39},right:{key:"ArrowRight",code:"ArrowRight",keyCode:39},home:{key:"Home",code:"Home",keyCode:36},end:{key:"End",code:"End",keyCode:35},pageup:{key:"PageUp",code:"PageUp",keyCode:33},pagedown:{key:"PageDown",code:"PageDown",keyCode:34},insert:{key:"Insert",code:"Insert",keyCode:45}},US_SYMBOL_KEYS=[["1","!","Digit1",49],["2","@","Digit2",50],["3","#","Digit3",51],["4","$","Digit4",52],["5","%","Digit5",53],["6","^","Digit6",54],["7","&","Digit7",55],["8","*","Digit8",56],["9","(","Digit9",57],["0",")","Digit0",48],[";",":","Semicolon",186],["=","+","Equal",187],[",","<","Comma",188],["-","_","Minus",189],[".",">","Period",190],["/","?","Slash",191],["`","~","Backquote",192],["[","{","BracketLeft",219],["\\","|","Backslash",220],["]","}","BracketRight",221],["'",'"',"Quote",222]],US_CHAR_MAP=(()=>{let map=new Map;map.set(" ",{key:" ",code:"Space",keyCode:32,text:" "});for(let vk=65;vk<=90;vk++){let upper=String.fromCharCode(vk),lower=upper.toLowerCase();map.set(lower,{key:lower,code:`Key${upper}`,keyCode:vk,text:lower}),map.set(upper,{key:upper,code:`Key${upper}`,keyCode:vk,text:upper,shift:!0})}for(let[plain,shifted,code,keyCode]of US_SYMBOL_KEYS)map.set(plain,{key:plain,code,keyCode,text:plain}),map.set(shifted,{key:shifted,code,keyCode,text:shifted,shift:!0});return map})(),MODIFIER_BITS={alt:1,control:2,ctrl:2,meta:4,cmd:4,command:4,shift:8}});import{randomBytes}from"node:crypto";import{existsSync as existsSync3,readFileSync as readFileSync3}from"node:fs";function extractDomain(url){if(!url)return"";try{return new URL(url).hostname||""}catch{return""}}function hasMaterialUrlChange(prevUrl,nextUrl){if(!nextUrl||prevUrl===nextUrl)return!1;try{let a=new URL(prevUrl),b=new URL(nextUrl);return a.origin!==b.origin||a.pathname!==b.pathname}catch{return prevUrl!==nextUrl}}function rectsEqual(a,b){if(a===b)return!0;if(!a||!b)return!1;return a.x===b.x&&a.y===b.y&&a.width===b.width&&a.height===b.height}function normalizeCaptchaRect(raw){if(!raw||typeof raw!=="object")return null;let r=raw,x=Number(r.x),y=Number(r.y),width=Number(r.width),height=Number(r.height);if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return null;return{x:Math.round(x),y:Math.round(y),width:Math.round(width),height:Math.round(height)}}function parseJpegDimensions(b64){if(!b64||b64.length<16)return null;let sliceLen=Math.min(b64.length,88000),alignedLen=sliceLen-sliceLen%4;if(alignedLen<8)return null;let buf;try{buf=Buffer.from(b64.slice(0,alignedLen),"base64")}catch{return null}if(buf.length<4||buf[0]!==255||buf[1]!==216)return null;let offset=2;while(offset+4<buf.length){if(buf[offset]!==255){offset++;continue}while(offset<buf.length&&buf[offset]===255)offset++;if(offset>=buf.length)break;let marker=buf[offset];if(offset++,marker===216||marker===217||marker===1||marker>=208&&marker<=215)continue;if(offset+2>buf.length)break;let segLen=buf[offset]<<8|buf[offset+1];if(segLen<2)break;if(marker===192||marker===193||marker===194||marker===195){if(offset+7<=buf.length){let height=buf[offset+3]<<8|buf[offset+4],width=buf[offset+5]<<8|buf[offset+6];if(width>0&&height>0)return{width,height}}return null}offset+=segLen}return null}function buttonToMask(button){if(button==="left")return 1;if(button==="right")return 2;if(button==="middle")return 4;return 0}function isValidMouseButton(v){return v==="left"||v==="right"||v==="middle"}function isFiniteCoord(v){return typeof v==="number"&&Number.isFinite(v)&&v>=-1e5&&v<=1e5}function validateHandoffInputEvent(raw){if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new HandoffError(400,"Invalid input event object");let ev=raw,type=ev.type;if(typeof type!=="string")throw new HandoffError(400,"Input event missing type");switch(type){case"click":case"mousedown":case"mouseup":{if(!isFiniteCoord(ev.x)||!isFiniteCoord(ev.y))throw new HandoffError(400,`Input event "${type}" requires finite x and y coordinates`);let button=ev.button===void 0?"left":isValidMouseButton(ev.button)?ev.button:(()=>{throw new HandoffError(400,`Input event "${type}" has invalid button`)})(),clickCount=1;if(ev.clickCount!==void 0){if(typeof ev.clickCount!=="number"||!Number.isFinite(ev.clickCount))throw new HandoffError(400,`Input event "${type}" has invalid clickCount`);clickCount=Math.max(1,Math.min(3,Math.trunc(ev.clickCount)))}return{type,x:Math.round(ev.x),y:Math.round(ev.y),button,clickCount,modifiers:ev.modifiers}}case"mousemove":{if(!isFiniteCoord(ev.x)||!isFiniteCoord(ev.y))throw new HandoffError(400,'Input event "mousemove" requires finite x and y coordinates');let button;if(ev.button!==void 0)if(ev.button==="none"||isValidMouseButton(ev.button))button=ev.button;else throw new HandoffError(400,'Input event "mousemove" has invalid button');let buttons;if(ev.buttons!==void 0){if(typeof ev.buttons!=="number"||!Number.isFinite(ev.buttons)||ev.buttons<0)throw new HandoffError(400,'Input event "mousemove" has invalid buttons bitmask');buttons=Math.trunc(ev.buttons)&31}return{type:"mousemove",x:Math.round(ev.x),y:Math.round(ev.y),button,buttons,modifiers:ev.modifiers}}case"wheel":{if(!isFiniteCoord(ev.x)||!isFiniteCoord(ev.y))throw new HandoffError(400,'Input event "wheel" requires finite x and y coordinates');let deltaX=ev.deltaX===void 0?0:ev.deltaX,deltaY=ev.deltaY===void 0?0:ev.deltaY;if(typeof deltaX!=="number"||!Number.isFinite(deltaX)||typeof deltaY!=="number"||!Number.isFinite(deltaY))throw new HandoffError(400,'Input event "wheel" requires finite deltaX and deltaY');return{type:"wheel",x:Math.round(ev.x),y:Math.round(ev.y),deltaX,deltaY,modifiers:ev.modifiers}}case"text":{if(typeof ev.text!=="string")throw new HandoffError(400,'Input event "text" requires a string payload');if(ev.text.length>MAX_TEXT_LENGTH)throw new HandoffError(400,`Input event "text" exceeds maximum length (${MAX_TEXT_LENGTH})`);return{type:"text",text:ev.text}}case"key":{if(typeof ev.key!=="string"||ev.key.length===0||ev.key.length>64)throw new HandoffError(400,'Input event "key" requires a non-empty key string');let code=typeof ev.code==="string"&&ev.code.length<=64?ev.code:void 0;return{type:"key",key:ev.key,code,modifiers:ev.modifiers}}case"back":return{type:"back"};case"forward":return{type:"forward"};case"reload":return{type:"reload",ignoreCache:Boolean(ev.ignoreCache)};default:throw new HandoffError(400,"Unsupported input event type")}}class HandoffManager{host;sessions=new Map;activeByTab=new Map;maxConcurrent;pollIntervalMs;initialFrameFallbackMs;webhookTimeoutMs;fetchImpl;pendingWebhooks=new Set;constructor(host,opts={}){this.host=host;this.maxConcurrent=opts.maxConcurrent??4,this.pollIntervalMs=opts.pollIntervalMs??2000,this.initialFrameFallbackMs=opts.initialFrameFallbackMs??250,this.webhookTimeoutMs=opts.webhookTimeoutMs??3000,this.fetchImpl=opts.fetchImpl??fetch}get activeCount(){return this.activeByTab.size}hasActiveForTab(tabId){return this.activeByTab.has(tabId)}getListenerCount(id){return this.sessions.get(id)?.listeners.size??0}list(includeEnded=!1){let out=[];for(let session of this.sessions.values())if(includeEnded||session.status==="active")out.push(this.toSummary(session));return out}get(id){let session=this.sessions.get(id);return session?this.toSummary(session):void 0}getLatestFrame(id){return this.sessions.get(id)?.latestFrame??null}async start(opts={}){this.host.touchActivity();let timeoutSec=this.parseTimeoutSec(opts.timeoutSec),quality=this.parseQuality(opts.quality),maxWidth=this.parseMaxWidth(opts.maxWidth),reason=typeof opts.reason==="string"&&opts.reason.trim().length>0?opts.reason.trim().slice(0,300):"Human assistance required",tab=await this.host.resolveTab({tabId:opts.tabId,mcpSessionId:opts.mcpSessionId,mode:opts.mode}),existingId=this.activeByTab.get(tab.targetId);if(existingId){let existing=this.sessions.get(existingId);if(existing&&existing.status==="active"&&!existing.tab.isDisposed){let reasonChanged=opts.reason!==void 0&&reason!==existing.reason,streamParamsChanged=opts.quality!==void 0&&quality!==existing.quality||opts.maxWidth!==void 0&&maxWidth!==existing.maxWidth;if(opts.reason!==void 0)existing.reason=reason;if(existing.timedOutWait=!1,existing.expiresAt=Date.now()+Math.round(timeoutSec*1000),this.scheduleExpiry(existing,timeoutSec*1000),streamParamsChanged)existing.quality=quality,existing.maxWidth=maxWidth,await existing.tab.session.send("Page.stopScreencast",{},3000).catch(()=>{}),await existing.tab.session.send("Page.startScreencast",{format:"jpeg",quality:existing.quality,maxWidth:existing.maxWidth,everyNthFrame:1});await this.refreshMetadata(existing,!1);let summary=this.toSummary(existing);if(this.emitState(existing,summary),reasonChanged)this.fireWebhook("updated",summary);return summary}if(existing)await this.finishSession(existing,"cancelled","Replaced stale session",!1);else this.activeByTab.delete(tab.targetId)}if(this.activeByTab.size>=this.maxConcurrent)throw new HandoffError(429,`Maximum concurrent handoff sessions (${this.maxConcurrent}) reached`);let id=`ho_${randomBytes(8).toString("hex")}`,now=Date.now(),initialUrl=tab.url||"about:blank",session={id,tab,tabId:tab.targetId,url:initialUrl,title:tab.title||"",domain:extractDomain(initialUrl),reason,status:"active",viewport:{...DEFAULT_VIEWPORT},captchaRect:null,createdAt:now,expiresAt:now+Math.round(timeoutSec*1000),timedOutWait:!1,quality,maxWidth,seq:0,latestFrame:null,pressedButtons:0,listeners:new Set,waiters:new Set,unsubs:[],inputQueue:Promise.resolve(),refreshing:!1};this.sessions.set(id,session),this.activeByTab.set(tab.targetId,id),this.host.inhibitIdle(id);try{await this.readInitialLayoutViewport(session),await this.refreshMetadata(session,!1),this.attachSessionListeners(session),await tab.session.send("Page.startScreencast",{format:"jpeg",quality:session.quality,maxWidth:session.maxWidth,everyNthFrame:1}),this.scheduleExpiry(session,timeoutSec*1000),this.startMetadataPolling(session),this.scheduleInitialFrameFallback(session)}catch(err){throw this.cleanupSessionResources(session),this.sessions.delete(id),this.activeByTab.delete(tab.targetId),this.host.releaseIdle(id),err}let summary=this.toSummary(session);return this.fireWebhook("created",summary),summary}subscribe(id,listener){let session=this.sessions.get(id);if(!session)throw new HandoffError(404,`Handoff session not found: ${id}`);try{if(listener.onState(this.toSummary(session)),session.latestFrame)listener.onFrame(session.latestFrame)}catch{return()=>{}}if(session.status!=="active"){try{listener.onClose?.()}catch{}return()=>{}}return session.listeners.add(listener),()=>{session.listeners.delete(listener)}}async dispatchInput(id,eventsInput){let session=this.sessions.get(id);if(!session)throw new HandoffError(404,`Handoff session not found: ${id}`);if(session.status!=="active")throw new HandoffError(409,`Handoff session is not active (status=${session.status})`);if(session.tab.isDisposed)throw await this.finishSession(session,"cancelled","Target tab closed",!0),new HandoffError(409,"Target tab is closed");let rawList=Array.isArray(eventsInput)?eventsInput:[eventsInput];if(rawList.length===0)throw new HandoffError(400,"No input events provided");if(rawList.length>MAX_EVENTS_PER_BATCH)throw new HandoffError(400,`Too many input events in one request (max ${MAX_EVENTS_PER_BATCH})`);let validated=rawList.map((raw)=>validateHandoffInputEvent(raw));this.host.touchActivity();let run=async()=>{if(session.status!=="active"||session.tab.isDisposed)throw new HandoffError(409,`Handoff session is not active (status=${session.status})`);for(let ev of validated)await this.executeSingleInput(session,ev)},next=session.inputQueue.then(run,run);return session.inputQueue=next.catch(()=>{}),next}async complete(id,status,note){if(status!=="done"&&status!=="cancelled")throw new HandoffError(400,'Complete status must be "done" or "cancelled"');let session=this.sessions.get(id);if(!session)throw new HandoffError(404,`Handoff session not found: ${id}`);if(session.status!=="active")return this.toSummary(session);let cleanNote=typeof note==="string"&&note.trim().length>0?note.trim().slice(0,500):void 0;return this.finishSession(session,status,cleanNote,!0)}async waitForCompletion(id,waitMs){let session=this.sessions.get(id);if(!session)throw new HandoffError(404,`Handoff session not found: ${id}`);if(session.status!=="active")return{completed:!0,summary:this.toSummary(session),note:session.note};if(waitMs<=0)return this.markTimedOutWait(session),{completed:!1,summary:this.toSummary(session)};return new Promise((resolve)=>{let settled=!1,onFinish=(res)=>{if(settled)return;settled=!0,clearTimeout(timer),session.waiters.delete(onFinish),resolve(res)},timer=setTimeout(()=>{if(settled)return;if(settled=!0,session.waiters.delete(onFinish),session.status==="active")this.markTimedOutWait(session),resolve({completed:!1,summary:this.toSummary(session)});else resolve({completed:!0,summary:this.toSummary(session),note:session.note})},waitMs);timer.unref(),session.waiters.add(onFinish)})}async handleTabClosed(targetId){let id=this.activeByTab.get(targetId);if(!id)return;let session=this.sessions.get(id);if(!session||session.status!=="active"){this.activeByTab.delete(targetId);return}await this.finishSession(session,"cancelled","Tab closed",!0)}async handleBrowserDisconnected(){let activeIds=[...this.activeByTab.values()];for(let id of activeIds){let session=this.sessions.get(id);if(session&&session.status==="active")await this.finishSession(session,"cancelled","Browser disconnected",!0)}}async disposeAll(){let activeIds=[...this.activeByTab.values()];for(let id of activeIds){let session=this.sessions.get(id);if(session&&session.status==="active")await this.finishSession(session,"cancelled","Daemon shutting down",!1)}this.activeByTab.clear()}async flushWebhooks(){if(this.pendingWebhooks.size===0)return;await Promise.allSettled([...this.pendingWebhooks])}markTimedOutWait(session){if(session.status!=="active")return;if(!session.timedOutWait)session.timedOutWait=!0,this.emitState(session,this.toSummary(session))}parseTimeoutSec(value){if(value===void 0)return DEFAULT_TIMEOUT_SEC;if(typeof value!=="number"||!Number.isFinite(value)||value<=0)throw new HandoffError(400,"timeout_sec must be a positive number");return Math.max(MIN_TIMEOUT_SEC,Math.min(MAX_TIMEOUT_SEC,value))}parseQuality(value){if(value===void 0)return DEFAULT_QUALITY;if(typeof value!=="number"||!Number.isFinite(value))throw new HandoffError(400,"quality must be a number");return Math.max(10,Math.min(100,Math.round(value)))}parseMaxWidth(value){if(value===void 0)return DEFAULT_MAX_WIDTH;if(typeof value!=="number"||!Number.isFinite(value))throw new HandoffError(400,"max_width must be a number");return Math.max(320,Math.min(3840,Math.round(value)))}toSummary(session){return{id:session.id,tab_id:session.tabId,url:session.url,title:session.title,domain:session.domain,reason:session.reason,status:session.status,viewport:{width:session.viewport.width,height:session.viewport.height},captcha_rect:session.captchaRect?{...session.captchaRect}:null,created_at:session.createdAt,expires_at:session.expiresAt,timed_out_wait:session.timedOutWait}}attachSessionListeners(session){let cdpSession=session.tab.session;session.unsubs.push(cdpSession.on("Page.screencastFrame",(params)=>{if(session.status!=="active")return;let frameSessionId=params.sessionId;if(typeof frameSessionId==="number")cdpSession.send("Page.screencastFrameAck",{sessionId:frameSessionId},3000).catch(()=>{});let data=typeof params.data==="string"?params.data:"";if(!data)return;if(session.fallbackFrameTimer)clearTimeout(session.fallbackFrameTimer),session.fallbackFrameTimer=void 0;let meta=params.metadata??{},deviceWidth=typeof meta.deviceWidth==="number"&&meta.deviceWidth>0?Math.round(meta.deviceWidth):session.viewport.width,deviceHeight=typeof meta.deviceHeight==="number"&&meta.deviceHeight>0?Math.round(meta.deviceHeight):session.viewport.height,viewportChanged=deviceWidth>0&&deviceHeight>0&&(deviceWidth!==session.viewport.width||deviceHeight!==session.viewport.height);if(viewportChanged)session.viewport={width:deviceWidth,height:deviceHeight};let jpegDims=parseJpegDimensions(data),width=jpegDims?.width??deviceWidth,height=jpegDims?.height??deviceHeight;if(!jpegDims&&width>session.maxWidth&&width>0){let scale=session.maxWidth/width;width=session.maxWidth,height=Math.max(1,Math.round(height*scale))}let timestampMs=Date.now();if(typeof meta.timestamp==="number"&&Number.isFinite(meta.timestamp)&&meta.timestamp>0)timestampMs=meta.timestamp<1000000000000?Math.round(meta.timestamp*1000):Math.round(meta.timestamp);let frame={seq:++session.seq,b64:data,width,height,device_width:deviceWidth,device_height:deviceHeight,timestamp_ms:timestampMs};if(session.latestFrame=frame,viewportChanged)this.emitState(session,this.toSummary(session));this.emitFrame(session,frame)})),session.unsubs.push(cdpSession.on("Page.frameNavigated",(params)=>{if(session.status!=="active")return;let frame=params.frame;if(!frame||frame.parentId||!frame.url)return;this.applyObservedUrl(session,frame.url),this.scheduleNavRefresh(session,200)})),session.unsubs.push(cdpSession.on("Page.navigatedWithinDocument",(params)=>{if(session.status!=="active")return;let url=typeof params.url==="string"?params.url:"";if(url)this.applyObservedUrl(session,url);this.scheduleNavRefresh(session,150)})),session.unsubs.push(cdpSession.on("Page.loadEventFired",()=>{if(session.status!=="active")return;this.scheduleNavRefresh(session,150)}))}applyObservedUrl(session,nextUrl){if(!nextUrl||nextUrl===session.url)return;let prevUrl=session.url;session.url=nextUrl,session.domain=extractDomain(nextUrl),session.tab.url=nextUrl;let summary=this.toSummary(session);if(this.emitState(session,summary),hasMaterialUrlChange(prevUrl,nextUrl))this.fireWebhook("updated",summary)}scheduleNavRefresh(session,delayMs){if(session.navRefreshTimer)clearTimeout(session.navRefreshTimer);session.navRefreshTimer=setTimeout(()=>{if(session.navRefreshTimer=void 0,session.status==="active")this.refreshMetadata(session,!0)},delayMs),session.navRefreshTimer.unref()}scheduleExpiry(session,timeoutMs){if(session.expiryTimer)clearTimeout(session.expiryTimer);session.expiryTimer=setTimeout(()=>{if(session.expiryTimer=void 0,session.status==="active")this.finishSession(session,"expired","Handoff session expired",!0)},Math.max(10,Math.round(timeoutMs))),session.expiryTimer.unref()}startMetadataPolling(session){if(this.pollIntervalMs<=0)return;if(session.pollTimer)clearInterval(session.pollTimer);session.pollTimer=setInterval(()=>{if(session.status!=="active")return;this.refreshMetadata(session,!0)},this.pollIntervalMs),session.pollTimer.unref()}scheduleInitialFrameFallback(session){if(this.initialFrameFallbackMs<=0)return;session.fallbackFrameTimer=setTimeout(()=>{if(session.fallbackFrameTimer=void 0,session.status!=="active"||session.latestFrame||session.tab.isDisposed)return;this.captureInitialFallbackFrame(session)},this.initialFrameFallbackMs),session.fallbackFrameTimer.unref()}async captureInitialFallbackFrame(session){try{let shot=await session.tab.session.send("Page.captureScreenshot",{format:"jpeg",quality:session.quality},4000);if(session.status!=="active"||session.latestFrame||!shot.data)return;let dims=parseJpegDimensions(shot.data),deviceWidth=session.viewport.width,deviceHeight=session.viewport.height,frame={seq:++session.seq,b64:shot.data,width:dims?.width??deviceWidth,height:dims?.height??deviceHeight,device_width:deviceWidth,device_height:deviceHeight,timestamp_ms:Date.now()};session.latestFrame=frame,this.emitFrame(session,frame)}catch{}}async readInitialLayoutViewport(session){try{let metrics=await session.tab.session.send("Page.getLayoutMetrics",{},2500),vp=metrics.cssLayoutViewport??metrics.layoutViewport;if(vp&&typeof vp.clientWidth==="number"&&vp.clientWidth>0&&typeof vp.clientHeight==="number"&&vp.clientHeight>0)session.viewport={width:Math.round(vp.clientWidth),height:Math.round(vp.clientHeight)}}catch{}}async refreshMetadata(session,emitOnChange){if(session.status!=="active"||session.tab.isDisposed||session.refreshing)return;session.refreshing=!0;try{let raw=await session.tab.isolated.evaluate(PAGE_METADATA_AND_CAPTCHA_SCRIPT,{timeoutMs:2500,awaitPromise:!1});if(session.status!=="active"||!raw||typeof raw!=="object")return;let{url:prevUrl,title:prevTitle,captchaRect:prevRect,viewport:prevVp}=session,nextUrl=typeof raw.url==="string"&&raw.url.length>0?raw.url:session.url,nextTitle=typeof raw.title==="string"?raw.title:session.title,nextRect=normalizeCaptchaRect(raw.captcha_rect),nextVp=prevVp;if(raw.viewport&&typeof raw.viewport.width==="number"&&raw.viewport.width>0&&typeof raw.viewport.height==="number"&&raw.viewport.height>0)nextVp={width:Math.round(raw.viewport.width),height:Math.round(raw.viewport.height)};session.url=nextUrl,session.domain=extractDomain(nextUrl),session.title=nextTitle,session.captchaRect=nextRect,session.viewport=nextVp,session.tab.url=nextUrl,session.tab.title=nextTitle;let changed=nextUrl!==prevUrl||nextTitle!==prevTitle||!rectsEqual(prevRect,nextRect)||nextVp.width!==prevVp.width||nextVp.height!==prevVp.height;if(emitOnChange&&changed){let summary=this.toSummary(session);if(this.emitState(session,summary),hasMaterialUrlChange(prevUrl,nextUrl))this.fireWebhook("updated",summary)}}catch{}finally{session.refreshing=!1}}async executeSingleInput(session,ev){let cdp=session.tab.session;switch(ev.type){case"click":{let button=ev.button??"left",mask=buttonToMask(button),clickCount=ev.clickCount??1,modifiers=parseKeyModifiers(ev.modifiers);await cdp.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:ev.x,y:ev.y,button:"none",buttons:session.pressedButtons,modifiers});for(let i=1;i<=clickCount;i++)await cdp.send("Input.dispatchMouseEvent",{type:"mousePressed",x:ev.x,y:ev.y,button,buttons:session.pressedButtons|mask,clickCount:i,modifiers}),await cdp.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:ev.x,y:ev.y,button,buttons:session.pressedButtons,clickCount:i,modifiers});return}case"mousedown":{let button=ev.button??"left",mask=buttonToMask(button),modifiers=parseKeyModifiers(ev.modifiers);session.pressedButtons|=mask,await cdp.send("Input.dispatchMouseEvent",{type:"mousePressed",x:ev.x,y:ev.y,button,buttons:session.pressedButtons,clickCount:ev.clickCount??1,modifiers});return}case"mousemove":{let modifiers=parseKeyModifiers(ev.modifiers),buttons=ev.buttons!==void 0?ev.buttons:session.pressedButtons,button=ev.button??(buttons&1?"left":buttons&2?"right":buttons&4?"middle":"none");await cdp.send("Input.dispatchMouseEvent",{type:"mouseMoved",x:ev.x,y:ev.y,button,buttons,modifiers});return}case"mouseup":{let button=ev.button??"left",mask=buttonToMask(button),modifiers=parseKeyModifiers(ev.modifiers);session.pressedButtons&=~mask,await cdp.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:ev.x,y:ev.y,button,buttons:session.pressedButtons,clickCount:ev.clickCount??1,modifiers});return}case"wheel":{let modifiers=parseKeyModifiers(ev.modifiers);await cdp.send("Input.dispatchMouseEvent",{type:"mouseWheel",x:ev.x,y:ev.y,deltaX:ev.deltaX??0,deltaY:ev.deltaY??0,modifiers});return}case"text":{if(ev.text.length===0)return;await cdp.send("Input.insertText",{text:ev.text});return}case"key":{await dispatchRemoteKey(cdp,ev.key,{code:ev.code,modifiers:ev.modifiers});return}case"back":case"forward":{let hist=await cdp.send("Page.getNavigationHistory",{},5000),idx=typeof hist.currentIndex==="number"?hist.currentIndex:-1,target=(Array.isArray(hist.entries)?hist.entries:[])[ev.type==="back"?idx-1:idx+1];if(!target)return;await cdp.send("Page.navigateToHistoryEntry",{entryId:target.id},8000),this.scheduleNavRefresh(session,250);return}case"reload":{await cdp.send("Page.reload",{ignoreCache:Boolean(ev.ignoreCache)},8000),this.scheduleNavRefresh(session,250);return}}}async finishSession(session,finalStatus,note,emitWebhook){if(session.status!=="active")return this.toSummary(session);if(session.status=finalStatus,session.note=note,session.endedAt=Date.now(),this.activeByTab.get(session.tabId)===session.id)this.activeByTab.delete(session.tabId);if(this.cleanupSessionResources(session),!session.tab.isDisposed)await session.tab.session.send("Page.stopScreencast",{},3000).catch(()=>{});this.host.releaseIdle(session.id);let summary=this.toSummary(session),waitResult={completed:!0,summary,note:session.note};for(let waiter of[...session.waiters])try{waiter(waitResult)}catch{}session.waiters.clear(),this.emitState(session,summary);for(let listener of[...session.listeners])try{listener.onClose?.()}catch{}if(session.listeners.clear(),emitWebhook){let hookEvent=finalStatus==="done"?"completed":finalStatus;this.fireWebhook(hookEvent,summary)}return this.pruneEndedSessions(),summary}cleanupSessionResources(session){if(session.expiryTimer)clearTimeout(session.expiryTimer),session.expiryTimer=void 0;if(session.pollTimer)clearInterval(session.pollTimer),session.pollTimer=void 0;if(session.fallbackFrameTimer)clearTimeout(session.fallbackFrameTimer),session.fallbackFrameTimer=void 0;if(session.navRefreshTimer)clearTimeout(session.navRefreshTimer),session.navRefreshTimer=void 0;for(let unsub of session.unsubs)try{unsub()}catch{}session.unsubs.length=0}pruneEndedSessions(){let ended=[];for(let s of this.sessions.values())if(s.status!=="active")ended.push(s);if(ended.length<=MAX_RETAINED_ENDED_SESSIONS)return;ended.sort((a,b)=>(a.endedAt??a.createdAt)-(b.endedAt??b.createdAt));let toRemove=ended.length-MAX_RETAINED_ENDED_SESSIONS;for(let i=0;i<toRemove;i++)this.sessions.delete(ended[i].id)}emitState(session,summary){for(let listener of[...session.listeners])try{listener.onState(summary)}catch{session.listeners.delete(listener)}}emitFrame(session,frame){for(let listener of[...session.listeners])try{listener.onFrame(frame)}catch{session.listeners.delete(listener)}}resolveWebhookConfig(){let cfg=this.host.config,rawUrl=cfg.handoffHookUrl??process.env.RAWCDP_HANDOFF_HOOK_URL,rawTokenFile=cfg.handoffHookTokenFile??process.env.RAWCDP_HANDOFF_HOOK_TOKEN_FILE,rawHeader=cfg.handoffHookHeader??process.env.RAWCDP_HANDOFF_HOOK_HEADER??"X-PC-Local-Token";return{url:rawUrl&&rawUrl.trim().length>0?rawUrl.trim():void 0,tokenFile:rawTokenFile&&rawTokenFile.trim().length>0?rawTokenFile.trim():void 0,header:rawHeader.trim()||"X-PC-Local-Token"}}fireWebhook(event,summary){let{url,tokenFile,header}=this.resolveWebhookConfig();if(!url)return;let payload={event,session:summary,timed_out_wait:summary.timed_out_wait},headers={"content-type":"application/json"};if(tokenFile&&existsSync3(tokenFile))try{let hookToken=readFileSync3(tokenFile,"utf8").trim();if(hookToken.length>0)headers[header]=hookToken}catch{}let task=(async()=>{let ac=new AbortController,timer=setTimeout(()=>ac.abort(),this.webhookTimeoutMs);timer.unref();try{await this.fetchImpl(url,{method:"POST",headers,body:JSON.stringify(payload),signal:ac.signal})}catch{}finally{clearTimeout(timer)}})();this.pendingWebhooks.add(task),task.finally(()=>{this.pendingWebhooks.delete(task)})}}var HandoffError,DEFAULT_TIMEOUT_SEC=300,MAX_TIMEOUT_SEC=900,MIN_TIMEOUT_SEC=0.05,DEFAULT_QUALITY=75,DEFAULT_MAX_WIDTH=1280,DEFAULT_VIEWPORT,MAX_RETAINED_ENDED_SESSIONS=32,MAX_EVENTS_PER_BATCH=100,MAX_TEXT_LENGTH=16384,PAGE_METADATA_AND_CAPTCHA_SCRIPT=`(() => {
  const selectors = [
    'iframe[src*="recaptcha"]',
    'iframe[src*="hcaptcha"]',
    'iframe[src*="challenges.cloudflare.com"]',
    'iframe[src*="turnstile"]',
    '.g-recaptcha',
    '.cf-turnstile',
    '.h-captcha'
  ];

  const roots = [document];
  const visited = new Set();
  for (let i = 0; i < roots.length && roots.length < 32; i++) {
    const r = roots[i];
    if (!r || visited.has(r)) continue;
    visited.add(r);
    try {
      const all = r.querySelectorAll('*');
      for (let j = 0; j < all.length && roots.length < 32; j++) {
        if (all[j].shadowRoot) roots.push(all[j].shadowRoot);
      }
    } catch {}
  }

  let best = null;
  let bestArea = 0;

  for (const root of roots) {
    for (const sel of selectors) {
      let nodes;
      try {
        nodes = root.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        if (!rect || rect.width < 20 || rect.height < 20) continue;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
        const area = rect.width * rect.height;
        if (area > bestArea) {
          bestArea = area;
          best = {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height)
          };
        }
      }
    }
  }

  const vw = Math.round(window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0);
  const vh = Math.round(window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0);

  return {
    url: typeof location !== 'undefined' ? (location.href || '') : '',
    title: typeof document !== 'undefined' ? (document.title || '') : '',
    viewport: vw > 0 && vh > 0 ? { width: vw, height: vh } : null,
    captcha_rect: best
  };
})()`;var init_handoff=__esm(()=>{init_input();HandoffError=class HandoffError extends Error{statusCode;constructor(statusCode,message){super(message);this.statusCode=statusCode;this.name="HandoffError"}};DEFAULT_VIEWPORT={width:1280,height:800}});function isJsonOrGraphql(mimeType,url){let m=mimeType.toLowerCase();if(m.includes("json")||m.includes("graphql"))return!0;if(m.includes("text/plain")&&/\/(api|graphql|v\d+)\b/i.test(url))return!0;return!1}function projectJson(data,pick,maxItems=20){if(!pick||!pick.trim())return data;let trimmed=pick.trim(),pathExpr=trimmed,objSpec=null,braceIdx=trimmed.indexOf(".{");if(braceIdx!==-1&&trimmed.endsWith("}"))pathExpr=trimmed.slice(0,braceIdx),objSpec=trimmed.slice(braceIdx+2,-1);else if(trimmed.startsWith("{")&&trimmed.endsWith("}"))pathExpr="",objSpec=trimmed.slice(1,-1);let current=pathExpr?evalPath(data,pathExpr,maxItems):data;if(objSpec!==null){let fields=parseObjectSpec(objSpec);if(Array.isArray(current))current=current.slice(0,maxItems).map((item)=>pickFields(item,fields));else if(current&&typeof current==="object")current=pickFields(current,fields)}else if(Array.isArray(current)&&current.length>maxItems)current=current.slice(0,maxItems);return current}function parseObjectSpec(spec){let out=[];for(let raw of spec.split(",")){let part=raw.trim();if(!part)continue;let colon=part.indexOf(":");if(colon!==-1){let alias=part.slice(0,colon).trim(),path=part.slice(colon+1).trim();if(alias&&path)out.push({alias,path})}else{let alias=part.split(".").pop()??part;out.push({alias,path:part})}}return out}function pickFields(item,fields){let result={};for(let f of fields)result[f.alias]=evalPath(item,f.path,20);return result}function evalPath(value,pathExpr,maxItems){let tokens=pathExpr.split(".").filter(Boolean),curr=value;for(let i=0;i<tokens.length;i++){if(curr===null||curr===void 0)return;let tok=tokens[i],bracketMatch=tok.match(/^([^[\]]*)\[(.*)\]$/);if(!bracketMatch){if(Array.isArray(curr)){let rest=tokens.slice(i).join(".");return curr.slice(0,maxItems).map((el)=>evalPath(el,rest,maxItems)).filter((v)=>v!==void 0)}if(typeof curr==="object")curr=curr[tok];else return;continue}let key=bracketMatch[1],idxSpec=bracketMatch[2].trim();if(key)if(typeof curr==="object"&&!Array.isArray(curr))curr=curr[key];else if(Array.isArray(curr))curr=curr.map((el)=>el&&typeof el==="object"?el[key]:void 0);else return;if(!Array.isArray(curr))return;if(idxSpec===""){let rest=tokens.slice(i+1).join(".");if(!rest)return curr.slice(0,maxItems);return curr.slice(0,maxItems).map((el)=>evalPath(el,rest,maxItems)).filter((v)=>v!==void 0)}if(idxSpec.includes(":")){let[sRaw,eRaw]=idxSpec.split(":"),start=sRaw?Number.parseInt(sRaw,10):0,end=eRaw?Number.parseInt(eRaw,10):curr.length,sliced=curr.slice(start,end),rest=tokens.slice(i+1).join(".");return rest?sliced.map((el)=>evalPath(el,rest,maxItems)):sliced}let idx=Number.parseInt(idxSpec,10);if(!Number.isFinite(idx))return;curr=idx<0?curr[curr.length+idx]:curr[idx]}return curr}function summarizeJsonShape(val,depth=0){if(val===null||typeof val!=="object")return typeof val;if(Array.isArray(val)){if(val.length===0)return"Array(0)";if(depth>=2)return`Array(${val.length})`;return{_arrayLen:val.length,sample0:summarizeJsonShape(val[0],depth+1)}}let obj=val,keys=Object.keys(obj);if(depth>=2)return`{${keys.slice(0,8).join(",")}${keys.length>8?",...":""}}`;let out={};for(let k of keys.slice(0,15))out[k]=summarizeJsonShape(obj[k],depth+1);if(keys.length>15)out._moreKeys=keys.length-15;return out}class NetworkTap{session;entries=[];inFlight=new Map;waiters=new Set;unsubs=[];seq=0;blockMode="none";constructor(session){this.session=session}get currentBlockMode(){return this.blockMode}async enable(){await this.session.send("Network.enable",{maxTotalBufferSize:16777216,maxResourceBufferSize:2097152}),this.unsubs.push(this.session.on("Network.requestWillBeSent",(params)=>{let requestId=String(params.requestId??"");if(!requestId)return;let req=params.request??{},url=String(req.url??""),method=String(req.method??"GET"),resourceType=String(params.type??"Other"),countedForSettle=!SETTLE_IGNORED_TYPES.has(resourceType)&&!url.startsWith("data:")&&!url.startsWith("blob:")&&!ANALYTICS_HOST_RE.test(url);this.inFlight.set(requestId,{requestId,url,method,resourceType,startedAt:Date.now(),countedForSettle})})),this.unsubs.push(this.session.on("Network.responseReceived",(params)=>{let requestId=String(params.requestId??""),pending=this.inFlight.get(requestId);if(!pending)return;let resp=params.response??{};if(pending.status=Number(resp.status??0),pending.mimeType=String(resp.mimeType??""),resp.url)pending.url=String(resp.url)})),this.unsubs.push(this.session.on("Network.loadingFailed",(params)=>{let requestId=String(params.requestId??"");this.inFlight.delete(requestId)})),this.unsubs.push(this.session.on("Network.loadingFinished",(params)=>{let requestId=String(params.requestId??""),pending=this.inFlight.get(requestId);if(this.inFlight.delete(requestId),!pending)return;if(!(pending.resourceType==="XHR"||pending.resourceType==="Fetch"))return;if(!isJsonOrGraphql(pending.mimeType??"",pending.url))return;let durationMs=Date.now()-pending.startedAt;this.captureBody(pending,durationMs)}))}dispose(){for(let u of this.unsubs)u();this.unsubs.length=0,this.inFlight.clear();for(let w of this.waiters)clearTimeout(w.timer),w.reject(Error("Tab closed while waiting for network response"));this.waiters.clear()}async setBlockAssets(mode){let urls=BLOCK_PATTERNS[mode]??[];return await this.session.send("Network.setBlockedURLs",{urls}),this.blockMode=mode,mode}getActiveSettleCount(now=Date.now()){let count=0;for(let[id,req]of this.inFlight){let age=now-req.startedAt;if(age>30000){this.inFlight.delete(id);continue}if(req.countedForSettle&&age<3000)count++}return count}clear(){this.entries.length=0}list(urlPattern){if(!urlPattern)return[...this.entries];let re=safeCompileRegex(urlPattern,"i");return this.entries.filter((e)=>re.test(e.url))}getByIndex(index){return this.entries.find((e)=>e.index===index)}latestMatching(urlPattern,sinceMs=0){let re=safeCompileRegex(urlPattern,"i");for(let i=this.entries.length-1;i>=0;i--){let e=this.entries[i];if(e.timestamp>=sinceMs&&re.test(e.url))return e}return}waitForResponse(opts){let timeoutMs=opts.timeoutMs??8000,sinceMs=opts.sinceMs??Date.now()-1000,pattern=safeCompileRegex(opts.urlPattern,"i");for(let i=this.entries.length-1;i>=0;i--){let e=this.entries[i];if(e.timestamp>=sinceMs&&pattern.test(e.url)&&(opts.status===void 0||e.status===opts.status))return Promise.resolve(e)}return new Promise((resolve,reject)=>{let waiter={pattern,status:opts.status,sinceMs,resolve,reject,timer:setTimeout(()=>{this.waiters.delete(waiter),reject(Error(`Timed out after ${timeoutMs}ms waiting for XHR/fetch matching /${opts.urlPattern}/`))},timeoutMs)};this.waiters.add(waiter)})}async captureBody(pending,durationMs){let bodyText,json,truncated=!1,bodySize=0;try{let res=await this.session.send("Network.getResponseBody",{requestId:pending.requestId},5000);if(typeof res.body==="string"){let raw=res.base64Encoded?Buffer.from(res.body,"base64").toString("utf8"):res.body;if(bodySize=Buffer.byteLength(raw,"utf8"),bodySize>MAX_BODY_BYTES)bodyText=raw.slice(0,MAX_BODY_BYTES),truncated=!0;else bodyText=raw;try{json=JSON.parse(raw)}catch{}}}catch{}let entry={index:++this.seq,requestId:pending.requestId,url:pending.url,method:pending.method,resourceType:pending.resourceType,status:pending.status??0,mimeType:pending.mimeType??"",timestamp:Date.now(),durationMs,bodyText,json,truncated,bodySize};if(this.entries.push(entry),this.entries.length>MAX_RING_ENTRIES)this.entries.shift();for(let w of[...this.waiters])if(entry.timestamp>=w.sinceMs&&w.pattern.test(entry.url)&&(w.status===void 0||entry.status===w.status))this.waiters.delete(w),clearTimeout(w.timer),w.resolve(entry)}}var MAX_RING_ENTRIES=50,MAX_BODY_BYTES=262144,SETTLE_IGNORED_TYPES,ANALYTICS_HOST_RE,BLOCK_PATTERNS;var init_network=__esm(()=>{init_secret();SETTLE_IGNORED_TYPES=new Set(["WebSocket","EventSource","Ping","CSPViolationReport","Media","Font","Image"]),ANALYTICS_HOST_RE=/(google-analytics\.com|googletagmanager\.com|doubleclick\.net|facebook\.net|segment\.(io|com)|mixpanel\.com|amplitude\.com|sentry\.io|datadoghq\.com|hotjar\.com|clarity\.ms|posthog\.com|intercom\.io|newrelic\.com|nr-data\.net|fullstory\.com|heap\.io|braze\.com|branch\.io|appsflyer\.com|clevertap\.com|moengage\.com|px\.ads\.linkedin\.com|log\.|telemetry\.)/i,BLOCK_PATTERNS={none:[],media:["*.png","*.jpg","*.jpeg","*.webp","*.gif","*.avif","*.svg","*.ico","*.mp4","*.webm","*.m3u8","*.ts","*.mp3","*.woff","*.woff2","*.ttf","*.otf"],strict:["*.png","*.jpg","*.jpeg","*.webp","*.gif","*.avif","*.svg","*.ico","*.mp4","*.webm","*.m3u8","*.mp3","*.woff","*.woff2","*.ttf","*.otf","*.css","*google-analytics.com*","*googletagmanager.com*","*doubleclick.net*","*hotjar.com*","*clarity.ms*","*segment.io*"]}});import{arch,platform as platform4,release}from"node:os";async function applyHeadlessStealth(session,rawUserAgent){if(!rawUserAgent.includes("HeadlessChrome/"))return;let userAgent=rawUserAgent.replace(/HeadlessChrome\//g,"Chrome/"),match=userAgent.match(/Chrome\/(\d+)\.(\d+)\.(\d+)\.(\d+)/),major=match?.[1]??"130",fullVersion=match?`${match[1]}.${match[2]}.${match[3]}.${match[4]}`:`${major}.0.0.0`,osPlat=platform4(),uaPlatform=osPlat==="darwin"?"macOS":osPlat==="win32"?"Windows":"Linux",uaArch=arch()==="arm64"?"arm":"x86",platformVersion=release().split("-")[0]??"6.0.0";await session.send("Emulation.setUserAgentOverride",{userAgent,acceptLanguage:"en-US,en;q=0.9",platform:osPlat==="darwin"?"MacIntel":osPlat==="win32"?"Win32":"Linux x86_64",userAgentMetadata:{brands:[{brand:"Not:A-Brand",version:"8"},{brand:"Chromium",version:major},{brand:"Google Chrome",version:major}],fullVersionList:[{brand:"Not:A-Brand",version:"8.0.0.0"},{brand:"Chromium",version:fullVersion},{brand:"Google Chrome",version:fullVersion}],fullVersion,platform:uaPlatform,platformVersion,architecture:uaArch,model:"",mobile:!1,bitness:"64",wow64:!1}})}function detectChallenge(input){let url=input.url||"",titleLower=(input.title||"").trim().toLowerCase(),frames=(input.frameUrls??[]).map((u)=>u.toLowerCase()),body=(input.bodySnippet??"").toLowerCase();if(frames.some((u)=>u.includes("challenges.cloudflare.com"))||url.toLowerCase().includes("/cdn-cgi/challenge-platform")||titleLower==="just a moment..."&&(body.includes("cloudflare")||body.includes("verify you are human")||body.includes("checking if the site connection is secure"))||titleLower.includes("attention required")&&body.includes("cloudflare"))return{detected:!0,challenge:"cloudflare_turnstile",reason:"Cloudflare human verification / Turnstile challenge detected",url};if(frames.some((u)=>u.includes("captcha-delivery.com")||u.includes("geo.captcha-delivery.com"))||body.includes("datadome"))return{detected:!0,challenge:"datadome",reason:"DataDome verification challenge detected",url};if(frames.some((u)=>u.includes("arkoselabs.com")||u.includes("funcaptcha.com")))return{detected:!0,challenge:"arkose_funcaptcha",reason:"Arkose Labs / FunCaptcha challenge detected",url};if(frames.some((u)=>u.includes("hcaptcha.com/captcha")||u.includes("newassets.hcaptcha.com/captcha"))&&(body.includes("verify you are human")||body.includes("hcaptcha")||body.length<1800))return{detected:!0,challenge:"hcaptcha",reason:"hCaptcha verification challenge detected",url};if(frames.some((u)=>(u.includes("google.com/recaptcha")||u.includes("recaptcha.net/recaptcha"))&&(u.includes("/bframe")||u.includes("/anchor")))&&(titleLower.includes("sorry")||body.includes("unusual traffic")||body.includes("i'm not a robot")||body.includes("verify you are human")||body.length<1500))return{detected:!0,challenge:"recaptcha",reason:"reCAPTCHA human verification challenge detected",url};if((titleLower==="access denied"||titleLower.includes("access denied"))&&(body.includes("reference #")||body.includes("errors.edgesuite.net")))return{detected:!0,challenge:"akamai_bot_manager",reason:"Akamai Bot Manager access challenge / block detected",url};if((titleLower.includes("robot check")||titleLower.includes("enter the characters you see")||titleLower.includes("human verification")||body.includes("type the characters you see in this image")||body.includes("enter the characters you see below"))&&body.length<3000)return{detected:!0,challenge:"captcha_interstitial",reason:"CAPTCHA human verification interstitial detected",url};return{detected:!1}}var init_stealth=()=>{};function buildWalkerExpression(scope,maxElements=260){return`(() => {
    const scopeArg = ${JSON.stringify(scope)};
    const MAX_ELS = ${maxElements};

    const INTERACTIVE_TAGS = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"]);
    const INTERACTIVE_ROLES = new Set([
      "button", "link", "textbox", "searchbox", "combobox", "listbox", "option",
      "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox",
      "menuitemradio", "slider", "spinbutton", "treeitem", "gridcell", "row"
    ]);
    const CHROME_TAGS = new Set(["HEADER", "NAV", "FOOTER", "ASIDE"]);
    const CHROME_ROLES = new Set(["banner", "navigation", "contentinfo", "complementary"]);
    const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "PATH", "META", "LINK", "HEAD"]);

    function isVisible(el) {
      if (typeof el.checkVisibility === "function") {
        try {
          if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        } catch {}
      }
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      if (r.bottom < -2000 || r.top > 25000) return false;
      return true;
    }

    function computeLocalCssPath(el, rootDoc) {
      if (el.id && /^[A-Za-z_][\\w:-]*$/.test(el.id)) {
        if (rootDoc === document && document.getElementById(el.id) === el) {
          return "#" + CSS.escape(el.id);
        }
        try {
          if (rootDoc.querySelector("#" + CSS.escape(el.id)) === el) {
            return "#" + CSS.escape(el.id);
          }
        } catch {}
      }
      const testId = el.getAttribute("data-testid") || el.getAttribute("data-test-id");
      if (testId) {
        return '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
      }
      const parts = [];
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 6) {
        let seg = cur.tagName.toLowerCase();
        if (cur.id && /^[A-Za-z_][\\w:-]*$/.test(cur.id)) {
          parts.unshift("#" + CSS.escape(cur.id));
          break;
        }
        const parent = cur.parentElement;
        if (parent) {
          let idx = 1;
          let hasNextSame = false;
          let sib = cur.previousElementSibling;
          while (sib) {
            if (sib.tagName === cur.tagName) idx++;
            sib = sib.previousElementSibling;
          }
          if (idx === 1) {
            let nextSib = cur.nextElementSibling;
            while (nextSib) {
              if (nextSib.tagName === cur.tagName) { hasNextSame = true; break; }
              nextSib = nextSib.nextElementSibling;
            }
          }
          if (idx > 1 || hasNextSame) {
            seg += ":nth-of-type(" + idx + ")";
          }
        }
        parts.unshift(seg);
        cur = parent;
        depth++;
      }
      return parts.join(" > ");
    }

    function computeCssPath(el) {
      const segments = [];
      let current = el;
      while (current) {
        const rootNode = current.getRootNode ? current.getRootNode() : document;
        segments.unshift(computeLocalCssPath(current, rootNode && rootNode.querySelectorAll ? rootNode : document));
        if (rootNode && rootNode.host) {
          current = rootNode.host;
        } else {
          break;
        }
      }
      return segments.join(" >>> ");
    }

    function cleanText(raw, maxLen) {
      if (!raw) return "";
      const s = raw.replace(/\\s+/g, " ").trim();
      return s.length > maxLen ? s.slice(0, maxLen) : s;
    }

    function getAccessibleName(el) {
      const aria = el.getAttribute("aria-label");
      if (aria && aria.trim()) return aria.trim().slice(0, 120);
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const txt = labelledBy.split(/\\s+/).map(id => document.getElementById(id)?.textContent || "").join(" ").replace(/\\s+/g, " ").trim();
        if (txt) return txt.slice(0, 120);
      }
      if (el.id && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA")) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl && lbl.textContent) {
          const lt = cleanText(lbl.textContent, 120);
          if (lt) return lt;
        }
      }
      if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") {
        const parentLabel = el.closest("label");
        if (parentLabel && parentLabel.textContent) {
          const lt = cleanText(parentLabel.textContent, 120);
          if (lt) return lt;
        }
      }
      if (el.tagName === "INPUT") {
        const t = (el.type || "").toLowerCase();
        if ((t === "submit" || t === "button" || t === "reset") && el.value) {
          return String(el.value).trim().slice(0, 120);
        }
        if (el.placeholder) return String(el.placeholder).trim().slice(0, 120);
        if (el.name) return String(el.name).trim().slice(0, 120);
      }
      const text = cleanText(el.textContent, 120);
      if (text) return text;
      const img = el.querySelector("img[alt]");
      if (img) {
        const alt = img.getAttribute("alt");
        if (alt && alt.trim()) return alt.trim().slice(0, 120);
      }
      const title = el.getAttribute("title");
      if (title && title.trim()) return title.trim().slice(0, 120);
      return "";
    }

    function inferRole(el) {
      const explicit = el.getAttribute("role");
      if (explicit) return explicit.toLowerCase();
      const tag = el.tagName;
      if (tag === "A") return "link";
      if (tag === "BUTTON") return "button";
      if (tag === "SELECT") return "combobox";
      if (tag === "TEXTAREA") return "textbox";
      if (tag === "SUMMARY") return "button";
      if (tag === "INPUT") {
        const t = (el.type || "text").toLowerCase();
        if (t === "file") return "file";
        if (t === "checkbox") return "checkbox";
        if (t === "radio") return "radio";
        if (t === "submit" || t === "button" || t === "reset") return "button";
        if (t === "search") return "searchbox";
        if (t === "range") return "slider";
        if (t === "number") return "spinbutton";
        return "textbox";
      }
      if (el.isContentEditable) return "textbox";
      return "button";
    }

    // Determine scoping root
    let root = document.body || document.documentElement;
    let scopeUsed = "full";
    const collapsedSummary = [];

    if (scopeArg === "auto") {
      // Only auto-scope to genuine blocking modals (dialog[open] or aria-modal="true") that contain interactive controls;
      // ignore non-modal corner toasts/chat/cookie banners with role="dialog" so main page content isn't hidden.
      const openDialog = Array.from(document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]'))
        .reverse()
        .find((d) => isVisible(d) && d.querySelector("iframe, button, a[href], input, select, textarea, [role=button], [role=link]"));
      if (openDialog) {
        root = openDialog;
        scopeUsed = "dialog";
      } else {
        const mainEl = document.querySelector('main, [role="main"]');
        if (mainEl && isVisible(mainEl) && (mainEl.textContent || "").trim().length > 20) {
          root = mainEl;
          scopeUsed = "main";
        }
      }
    } else if (scopeArg === "main") {
      const mainEl = document.querySelector('main, [role="main"]');
      if (mainEl && isVisible(mainEl)) {
        root = mainEl;
        scopeUsed = "main";
      }
    } else if (scopeArg && scopeArg !== "full") {
      try {
        const custom = document.querySelector(scopeArg);
        if (custom) {
          root = custom;
          scopeUsed = scopeArg;
        }
      } catch {}
    }

    // Count collapsed chrome landmarks when scoped to main/dialog
    if (scopeUsed === "main" || scopeUsed === "dialog") {
      const counts = {};
      for (const lm of document.querySelectorAll('header, nav, footer, aside, [role="banner"], [role="navigation"], [role="contentinfo"], [role="complementary"]')) {
        if (root.contains(lm) || !isVisible(lm)) continue;
        const kind = lm.getAttribute("role") || lm.tagName.toLowerCase();
        const interactives = lm.querySelectorAll("a[href], button, input, [role=button], [role=link]").length;
        if (interactives > 0) counts[kind] = (counts[kind] || 0) + interactives;
      }
      for (const [k, v] of Object.entries(counts)) {
        collapsedSummary.push(k + "(" + v + ")");
      }
    }

    const headings = [];
    const alerts = [];
    const elements = [];
    let hasClosedShadowCandidates = false;

    const visited = new WeakSet();

    function walk(node, ancestorInteractive) {
      if (!node || elements.length >= MAX_ELS) return;
      if (node.nodeType === 1) {
        const el = node;
        if (visited.has(el)) return;
        visited.add(el);

        const tag = el.tagName;
        if (SKIP_TAGS.has(tag)) return;

        // Detect custom elements that might host closed Shadow DOM
        if (tag.includes("-") && !el.shadowRoot && el.childNodes.length === 0) {
          hasClosedShadowCandidates = true;
        }

        // Skip collapsed chrome landmarks if we fell back to body on auto
        if (scopeArg === "auto" && scopeUsed === "full" && (CHROME_TAGS.has(tag) || CHROME_ROLES.has(el.getAttribute("role") || ""))) {
          if (isVisible(el)) {
            const count = el.querySelectorAll("a[href], button, input, [role=button], [role=link]").length;
            if (count > 8) {
              collapsedSummary.push((el.getAttribute("role") || tag.toLowerCase()) + "(" + count + ")");
              return;
            }
          }
        }

        const roleAttr = (el.getAttribute("role") || "").toLowerCase();
        if ((roleAttr === "alert" || roleAttr === "status" || el.getAttribute("aria-live")) && alerts.length < 8) {
          const atxt = cleanText(el.textContent, 160);
          if (atxt && atxt.length > 2 && isVisible(el)) {
            alerts.push(atxt);
          }
        }

        if ((tag === "H1" || tag === "H2" || tag === "H3") && headings.length < 15) {
          const htxt = cleanText(el.textContent, 120);
          if (htxt && isVisible(el)) headings.push({ level: tag.toLowerCase(), text: htxt });
        }

        const isSemanticInteractive =
          (tag === "A" && el.hasAttribute("href")) ||
          (INTERACTIVE_TAGS.has(tag) && tag !== "A") ||
          INTERACTIVE_ROLES.has(roleAttr) ||
          el.isContentEditable ||
          (el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1");

        let isNonAriaClickable = false;
        if (!isSemanticInteractive && !ancestorInteractive && (tag === "DIV" || tag === "SPAN" || tag === "LI" || tag === "LABEL")) {
          if (el.hasAttribute("onclick") || el.getAttribute("data-action")) {
            isNonAriaClickable = true;
          } else if (el.childElementCount <= 2 && el.parentElement && el.parentElement.tagName !== "P") {
            // Fast zero-layout pre-check before touching getComputedStyle
            const rawTxt = el.textContent;
            if (rawTxt && rawTxt.length > 0 && rawTxt.length <= 70) {
              const trimmed = rawTxt.trim();
              if (trimmed.length > 0 && trimmed.length <= 60 && getComputedStyle(el).cursor === "pointer") {
                isNonAriaClickable = true;
              }
            }
          }
        }

        let collected = false;
        // Hidden file inputs are actionable through DOM.setFileInputFiles.
        if ((isSemanticInteractive || isNonAriaClickable) && (isVisible(el) || (tag === "INPUT" && el.type === "file"))) {
          const r = el.getBoundingClientRect();
          const role = inferRole(el);
          const name = getAccessibleName(el);
          const isInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
          if (name || isInput || el.isContentEditable || role === "checkbox" || role === "radio" || role === "switch") {
            const item = {
              tag: tag.toLowerCase(),
              role,
              name,
              cssPath: computeCssPath(el),
              rect: {
                x: Math.round(r.x),
                y: Math.round(r.y),
                width: Math.round(r.width),
                height: Math.round(r.height),
              },
            };
            if (el.placeholder) item.placeholder = String(el.placeholder).slice(0, 80);
            if (tag === "INPUT") {
              item.type = (el.type || "text").toLowerCase();
              if (item.type === "checkbox" || item.type === "radio") {
                item.checked = Boolean(el.checked);
              } else if (item.type !== "file" && el.value) {
                item.value = item.type === "password" ? "***" : String(el.value).slice(0, 80);
              }
            } else if (tag === "TEXTAREA" && el.value) {
              item.value = String(el.value).slice(0, 80);
            } else if (tag === "SELECT") {
              const selOpt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
              if (selOpt) item.value = (selOpt.text || selOpt.value || "").trim().slice(0, 80);
            }
            if (tag === "A" && el.getAttribute("href")) {
              const href = el.getAttribute("href");
              if (href && !href.startsWith("javascript:")) item.href = href.slice(0, 140);
            }
            if (el.disabled || el.getAttribute("aria-disabled") === "true") item.disabled = true;
            if (el.getAttribute("aria-checked") === "true") item.checked = true;
            if (el.getAttribute("aria-selected") === "true") item.selected = true;
            const exp = el.getAttribute("aria-expanded");
            if (exp === "true") item.expanded = true;
            else if (exp === "false") item.expanded = false;
            if (el.required || el.getAttribute("aria-required") === "true") item.required = true;
            if (isNonAriaClickable) item.nonAriaClickable = true;

            elements.push(item);
            collected = true;
          }
        }

        // Pierce open Shadow DOM automatically
        if (el.shadowRoot) {
          for (const ch of el.shadowRoot.children) {
            walk(ch, ancestorInteractive || collected);
          }
        }

        // Recurse into children (skip nested text inside already-collected leaf buttons/links)
        if (!(collected && (tag === "BUTTON" || tag === "A" || tag === "OPTION"))) {
          for (let ch = el.firstElementChild; ch; ch = ch.nextElementSibling) {
            walk(ch, ancestorInteractive || collected);
          }
        }
      }
    }

    walk(root, false);

    // Zero-layout fast text snippet for challenge detection (avoids expensive full-doc innerText layout)
    let bodySnippet = "";
    const tw = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    while (bodySnippet.length < 1200) {
      const n = tw.nextNode();
      if (!n) break;
      const pTag = n.parentElement && n.parentElement.tagName;
      if (pTag === "SCRIPT" || pTag === "STYLE" || pTag === "NOSCRIPT") continue;
      const t = (n.nodeValue || "").trim();
      if (t) bodySnippet += (bodySnippet ? " " : "") + t;
    }
    bodySnippet = bodySnippet.slice(0, 1200);

    return {
      url: location.href,
      title: document.title || "",
      scopeUsed,
      collapsedSummary,
      headings,
      alerts: Array.from(new Set(alerts)),
      bodySnippet,
      hasClosedShadowCandidates,
      elements,
    };
  })()`}async function augmentClosedShadowElements(tab,existingCount){try{let nodes=(await tab.session.send("Accessibility.queryAXTree",{accessibleName:""},4000).catch(()=>({nodes:[]}))).nodes??[];if(nodes.length===0)return[];let interactive=new Set(["button","link","textbox","searchbox","combobox","checkbox","radio","switch","tab"]),added=[],idx=existingCount;for(let n of nodes){if(n.ignored||!n.backendDOMNodeId)continue;let role=String(n.role?.value??"").toLowerCase(),name=String(n.name?.value??"").trim();if(!interactive.has(role)||!name)continue;if(added.length>=30)break;let quad=(await tab.session.send("DOM.getBoxModel",{backendNodeId:n.backendDOMNodeId},1500).catch(()=>null))?.model?.content;if(!quad||quad.length<8)continue;let x=Math.round(Math.min(quad[0],quad[2],quad[4],quad[6])),y=Math.round(Math.min(quad[1],quad[3],quad[5],quad[7])),width=Math.round(Math.max(quad[0],quad[2],quad[4],quad[6])-x),height=Math.round(Math.max(quad[1],quad[3],quad[5],quad[7])-y);if(width<2||height<2)continue;idx++,added.push({ref:`@e${idx}`,frameIndex:0,sessionId:tab.sessionId,tag:role,role,name,closedShadow:!0,backendNodeId:n.backendDOMNodeId,rect:{x,y,width,height}})}return added}catch{return[]}}async function extractPageSnapshot(tab,opts={}){let t0=performance.now(),scope=opts.scope??"auto",maxElements=opts.maxElements??240,[mainRaw,frames]=await Promise.all([tab.isolated.evaluate(buildWalkerExpression(scope,maxElements)),tab.childFrames()]),elements=mainRaw.elements.map((el,i)=>({...el,ref:`@e${i+1}`,frameIndex:0,sessionId:tab.sessionId})),source="isolated-js",results=await Promise.allSettled(frames.map(async(frame)=>{let raw=await frame.isolated.evaluate(buildWalkerExpression("full",maxElements),{timeoutMs:4000});return{frame,raw}}));for(let r of results){if(r.status!=="fulfilled"||!r.value.raw)continue;let{frame,raw}=r.value;if(!tab.getChildFrame(frame.frameIndex))continue;if(raw.elements.length>0)source="hybrid-cdp";raw.elements.forEach((el,idx)=>{elements.push({...el,ref:`@f${frame.frameIndex}e${idx+1}`,frameIndex:frame.frameIndex,frameId:frame.frameId,sessionId:frame.sessionId})})}if((opts.pierceClosedShadow||mainRaw.hasClosedShadowCandidates)&&elements.length<40){let extra=await augmentClosedShadowElements(tab,elements.length);if(extra.length>0){source="hybrid-cdp";let seen=new Set(elements.map((e)=>`${e.role}|${e.name}`));for(let x of extra)if(!seen.has(`${x.role}|${x.name}`))elements.push(x),seen.add(`${x.role}|${x.name}`)}}let webMcpTools=[...tab.webMcpTools.values()].map((t)=>({name:t.name,description:t.description,frameId:t.frameId})),snapshot={timestamp:Date.now(),url:mainRaw.url||tab.url,title:mainRaw.title||tab.title,scope:mainRaw.scopeUsed,collapsedSummary:mainRaw.collapsedSummary,headings:mainRaw.headings,alerts:mainRaw.alerts,elements,webMcpTools,frameCount:1+frames.length,extractionMs:Number((performance.now()-t0).toFixed(1)),source};return tab.updateSnapshot(snapshot),{snapshot,bodySnippet:mainRaw.bodySnippet}}async function extractStructuredContent(tab,mode,opts={}){let maxChars=opts.maxChars??6000;if(mode==="webmcp"){let cdpTools=[...tab.webMcpTools.values()],pageTools=await tab.isolated.evaluate(`(() => {
          try {
            const mc = navigator.modelContext;
            if (!mc) return [];
            const list = typeof mc.listTools === "function" ? mc.listTools() : [];
            return Array.isArray(list) ? list.map(t => ({ name: String(t.name || ""), description: String(t.description || "") })) : [];
          } catch { return []; }
        })()`).catch(()=>[]),combined=[...cdpTools.map((t)=>({name:t.name,description:t.description,frameId:t.frameId,inputSchema:t.inputSchema})),...pageTools.filter((p)=>!cdpTools.some((c)=>c.name===p.name))];if(combined.length===0)return"No WebMCP tools registered on this page.";return JSON.stringify(combined,null,2).slice(0,maxChars)}if(mode==="find"){let query=opts.query??"";if(!query)throw Error('browser_inspect view="find" requires a non-empty query');let snapRes=await extractPageSnapshot(tab,{scope:opts.scope??"full"}),re,regexLit=query.match(/^\/(.+)\/([gimsuy]*)$/);if(regexLit)re=safeCompileRegex(regexLit[1],regexLit[2]||"i");else re=safeCompileRegex(query.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),"i");let hits=[];for(let el of snapRes.snapshot.elements){let hay=`${el.name} ${el.placeholder??""} ${el.value??""} ${el.href??""} ${el.role}`;if(re.test(hay))hits.push(`${el.ref} ${el.role} "${el.name}"${el.href?` -> ${el.href}`:""}`)}let textHits=await tab.isolated.evaluate(`(() => {
        const re = new RegExp(${JSON.stringify(re.source)}, ${JSON.stringify(re.flags.replace("g",""))});
        const lines = ((document.body && document.body.innerText) || "").split(/\\n+/).map(s => s.trim()).filter(Boolean);
        const out = [];
        for (const l of lines) {
          if (re.test(l)) {
            out.push(l.slice(0, 180));
            if (out.length >= 25) break;
          }
        }
        return out;
      })()`),sections=[];if(sections.push(`# Find ${JSON.stringify(query)} | ${snapRes.snapshot.url}`),hits.length>0)sections.push(`Matching interactive refs (${hits.length}):
${hits.slice(0,40).join(`
`)}`);if(textHits.length>0)sections.push(`Matching text lines (${textHits.length}):
${textHits.map((l)=>`- ${l}`).join(`
`)}`);if(hits.length===0&&textHits.length===0)sections.push("No matches found.");return sections.join(`

`).slice(0,maxChars)}if(mode==="links")return(await tab.isolated.evaluate(`(() => {
        const root = ${opts.scope&&opts.scope!=="full"&&opts.scope!=="auto"?`document.querySelector(${JSON.stringify(opts.scope)}) || document.body`:'document.querySelector("main, [role=main]") || document.body'};
        const seen = new Set();
        const out = [];
        for (const a of root.querySelectorAll("a[href]")) {
          const href = a.href;
          if (!href || href.startsWith("javascript:") || seen.has(href)) continue;
          const text = (a.innerText || a.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 100);
          if (!text) continue;
          seen.add(href);
          out.push({ text, href });
          if (out.length >= 120) break;
        }
        return out;
      })()`)).map((l)=>`- [${l.text}](${l.href})`).join(`
`).slice(0,maxChars);if(mode==="table"){let tables=await tab.isolated.evaluate(`(() => {
        const out = [];
        for (const tbl of document.querySelectorAll("table")) {
          const rows = Array.from(tbl.querySelectorAll("tr")).map(tr =>
            Array.from(tr.querySelectorAll("th, td")).map(c => (c.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 120))
          ).filter(r => r.some(Boolean));
          if (rows.length === 0) continue;
          const headers = rows[0] || [];
          const body = rows.slice(1, 51);
          const cap = tbl.querySelector("caption")?.innerText?.trim();
          out.push({ caption: cap || undefined, headers, rows: body });
          if (out.length >= 10) break;
        }
        return out;
      })()`);if(tables.length===0)return"No HTML tables found on page.";return JSON.stringify(tables,null,2).slice(0,maxChars)}if(mode==="markdown")return(await tab.isolated.evaluate(`(() => {
        const root = ${opts.scope&&opts.scope!=="full"&&opts.scope!=="auto"?`document.querySelector(${JSON.stringify(opts.scope)}) || document.body`:'document.querySelector("article, main, [role=main]") || document.body'};
        const lines = ["# " + (document.title || ""), ""];
        const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "NAV", "FOOTER", "ASIDE", "SVG"]);
        function visit(el) {
          if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return;
          if (typeof el.checkVisibility === "function" && !el.checkVisibility()) return;
          const tag = el.tagName;
          if (/^H[1-6]$/.test(tag)) {
            const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
            if (t) lines.push("#".repeat(Number(tag[1])) + " " + t, "");
            return;
          }
          if (tag === "P" || tag === "BLOCKQUOTE") {
            const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
            if (t) lines.push((tag === "BLOCKQUOTE" ? "> " : "") + t, "");
            return;
          }
          if (tag === "LI") {
            const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
            if (t) lines.push("- " + t);
            return;
          }
          if (tag === "PRE") {
            const t = (el.innerText || "").trim();
            if (t) lines.push("\`\`\`", t.slice(0, 1500), "\`\`\`", "");
            return;
          }
          for (const ch of el.children) visit(ch);
        }
        visit(root);
        return lines.join("\\n");
      })()`)).slice(0,maxChars);let text=await tab.isolated.evaluate(`(() => {
      const root = ${opts.scope&&opts.scope!=="full"&&opts.scope!=="auto"?`document.querySelector(${JSON.stringify(opts.scope)}) || document.body`:'document.querySelector("article, main, [role=main]") || document.body'};
      if (!root) return "";
      const clone = root.cloneNode(true);
      for (const bad of clone.querySelectorAll("script, style, noscript, svg, nav, footer, aside")) {
        bad.remove();
      }
      return (clone.innerText || clone.textContent || "")
        .replace(/[ \\t]+/g, " ")
        .replace(/\\n{3,}/g, "\\n\\n")
        .trim();
    })()`);return`# ${tab.title||"(untitled)"} | ${tab.url}

${text}`.slice(0,maxChars)}async function captureScreenshot(tab,opts={}){let quality=opts.quality??(opts.annotate?65:70),annotatedRefs=0;if(opts.annotate){let boxes=(tab.lastSnapshot??(await extractPageSnapshot(tab,{scope:"auto"})).snapshot).elements.filter((e)=>e.frameIndex===0&&e.rect.width>0&&e.rect.height>0).slice(0,80).map((e)=>({ref:e.ref,...e.rect}));annotatedRefs=boxes.length,await tab.isolated.evaluate(`(() => {
        const prev = document.getElementById("__hp_som_overlay__");
        if (prev) prev.remove();
        const wrap = document.createElement("div");
        wrap.id = "__hp_som_overlay__";
        wrap.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
        const items = ${JSON.stringify(boxes)};
        for (const it of items) {
          if (it.y + it.height < 0 || it.y > window.innerHeight) continue;
          const box = document.createElement("div");
          box.style.cssText = "position:fixed;border:1.5px solid #e11d48;box-sizing:border-box;left:" + it.x + "px;top:" + it.y + "px;width:" + it.width + "px;height:" + it.height + "px;";
          const lbl = document.createElement("span");
          lbl.textContent = it.ref;
          lbl.style.cssText = "position:absolute;left:0;top:-14px;background:#e11d48;color:#fff;font:700 10px/12px monospace;padding:1px 3px;border-radius:2px;white-space:nowrap;";
          box.appendChild(lbl);
          wrap.appendChild(box);
        }
        document.documentElement.appendChild(wrap);
      })()`)}try{let data=(await tab.session.send("Page.captureScreenshot",{format:"jpeg",quality,fromSurface:!0,captureBeyondViewport:Boolean(opts.fullPage)})).data??"",bytes=Math.floor(data.length*3/4);return{dataBase64:data,mimeType:"image/jpeg",bytes,annotatedRefs}}finally{if(opts.annotate)await tab.isolated.evaluate('document.getElementById("__hp_som_overlay__")?.remove()').catch(()=>{})}}var init_extractor=__esm(()=>{init_secret()});function getFrameHandles(tab,frameIndex){if(frameIndex===0)return{session:tab.session,isolated:tab.isolated};let child=tab.getChildFrame(frameIndex);if(!child)throw Error(`Frame @f${frameIndex} is no longer attached`);return{session:child.session,isolated:child.isolated}}function matchesLocator(el,loc){if(loc.role&&el.role.toLowerCase()!==loc.role.toLowerCase())return!1;if(loc.name){let needle=loc.name.trim().toLowerCase();if(!`${el.name} ${el.label??""}`.toLowerCase().includes(needle))return!1}if(loc.placeholder){let needle=loc.placeholder.toLowerCase();if(!(el.placeholder??"").toLowerCase().includes(needle))return!1}if(loc.label){let needle=loc.label.toLowerCase();if(!`${el.label??""} ${el.name} ${el.placeholder??""}`.toLowerCase().includes(needle))return!1}if(loc.text){let needle=loc.text.toLowerCase();if(!el.name.toLowerCase().includes(needle))return!1}return!0}async function resolveTarget(tab,target,opts={}){if(typeof target==="string"){let trimmed=target.trim();if(trimmed.startsWith("@")){let el=tab.refMap.get(trimmed);if(!el&&opts.allowRefresh!==!1)await extractPageSnapshot(tab,{scope:"auto"}),el=tab.refMap.get(trimmed);if(!el)throw Error(`Element ref "${trimmed}" not found in current page snapshot. Call browser_inspect or use a semantic locator.`);let handles=getFrameHandles(tab,el.frameIndex);return{label:`${el.ref} ${el.role} "${el.name}"`,frameIndex:el.frameIndex,session:handles.session,isolated:handles.isolated,cssPath:el.cssPath,backendNodeId:el.backendNodeId,ref:el.ref,element:el}}return{label:`css(${trimmed})`,frameIndex:0,session:tab.session,isolated:tab.isolated,cssPath:trimmed}}if(target.css)return{label:`css(${target.css})`,frameIndex:0,session:tab.session,isolated:tab.isolated,cssPath:target.css};let needle=target.name?.trim().toLowerCase()??"",word=new RegExp("\\b"+needle.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"\\b"),liveMatch=await tab.isolated.evaluate(`(() => {
      const loc = ${JSON.stringify(target)};
      const wantRole = (loc.role || "").toLowerCase();
      const wantName = ${JSON.stringify(needle)};
      const word = new RegExp(${JSON.stringify(word.source)});
      const wantPh = (loc.placeholder || "").toLowerCase();
      const wantLabel = (loc.label || "").toLowerCase();
      const wantText = (loc.text || "").toLowerCase();
      const wantIndex = typeof loc.index === "number" ? loc.index : 0;

      function isVis(el) {
        if (typeof el.checkVisibility === "function") {
          try { if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false; } catch {}
        }
        const r = el.getBoundingClientRect();
        return r.width >= 2 && r.height >= 2;
      }

      function inferRole(el) {
        const r = el.getAttribute("role");
        if (r) return r.toLowerCase();
        const t = el.tagName;
        if (t === "A") return "link";
        if (t === "BUTTON" || t === "SUMMARY") return "button";
        if (t === "SELECT") return "combobox";
        if (t === "TEXTAREA") return "textbox";
        if (t === "INPUT") {
          const it = (el.type || "text").toLowerCase();
          if (it === "file") return "file";
          if (it === "checkbox") return "checkbox";
          if (it === "radio") return "radio";
          if (it === "submit" || it === "button" || it === "reset") return "button";
          if (it === "search") return "searchbox";
          return "textbox";
        }
        if (el.isContentEditable) return "textbox";
        return "";
      }

      function getLabel(el) {
        const aria = el.getAttribute("aria-label") || "";
        if (aria.trim()) return aria.trim();
        if (el.id) {
          const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (l && l.innerText) return l.innerText.trim();
        }
        const pl = el.closest("label");
        if (pl && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA")) {
          if (pl.innerText) return pl.innerText.trim();
        }
        if (el.tagName === "INPUT" && (el.type === "submit" || el.type === "button") && el.value) {
          return el.value.trim();
        }
        return (el.innerText || el.textContent || el.getAttribute("title") || "").replace(/\\s+/g, " ").trim().slice(0, 140);
      }

      function cssPath(el) {
        if (el.id && /^[A-Za-z_][\\w:-]*$/.test(el.id)) {
          try {
            if (document.querySelectorAll("#" + CSS.escape(el.id)).length === 1) return "#" + CSS.escape(el.id);
          } catch {}
        }
        const parts = [];
        let cur = el;
        let depth = 0;
        while (cur && cur.nodeType === 1 && depth < 7) {
          let seg = cur.tagName.toLowerCase();
          if (cur.id && /^[A-Za-z_][\\w:-]*$/.test(cur.id)) {
            parts.unshift("#" + CSS.escape(cur.id));
            break;
          }
          const p = cur.parentElement;
          if (p) {
            let idx = 1;
            let s = cur.previousElementSibling;
            while (s) { if (s.tagName === cur.tagName) idx++; s = s.previousElementSibling; }
            if (idx > 1) seg += ":nth-of-type(" + idx + ")";
          }
          parts.unshift(seg);
          cur = p;
          depth++;
        }
        return parts.join(" > ");
      }

      const selector = wantPh || wantLabel
        ? "input, textarea, select, [contenteditable=true], [role=textbox], [role=searchbox], [role=combobox], button, a[href], [role]"
        : "a[href], button, input, textarea, select, summary, [role], [contenteditable=true], [tabindex], [onclick], div, span";

      const matches = [];
      const all = document.querySelectorAll(selector);
      for (const el of all) {
        if ((el.tagName === "DIV" || el.tagName === "SPAN") && !wantText && !el.getAttribute("role")) continue;
        if (!isVis(el)) continue;
        const role = inferRole(el);
        const name = getLabel(el);
        const ph = (el.placeholder || "").toLowerCase();
        const nameLow = name.toLowerCase();

        if (wantRole && role !== wantRole) continue;
        if (wantPh && !ph.includes(wantPh)) continue;
        if (wantName && !nameLow.includes(wantName)) continue;
        if (wantLabel && !nameLow.includes(wantLabel) && !ph.includes(wantLabel)) continue;
        if (wantText) {
          const txt = (el.innerText || "").replace(/\\s+/g, " ").trim().toLowerCase();
          if (!txt.includes(wantText)) continue;
          // Prefer leaf-ish elements over huge wrappers
          if (txt.length > wantText.length + 120 && el.childElementCount > 3) continue;
        }

        const rank = wantName
          ? (nameLow === wantName ? 2 : word.test(nameLow) ? 1 : 0)
          : Number(Boolean(wantPh) && ph === wantPh);
        matches.push({ el, role: role || el.tagName.toLowerCase(), name, rank });
      }

      matches.sort((a, b) => b.rank - a.rank);
      const picked = matches[wantIndex];
      if (!picked) return null;
      return { cssPath: cssPath(picked.el), role: picked.role, name: picked.name };
    })()`);if(liveMatch)return{label:`${liveMatch.role} "${liveMatch.name}"`,frameIndex:0,session:tab.session,isolated:tab.isolated,cssPath:liveMatch.cssPath};if(opts.allowRefresh!==!1){let{snapshot}=await extractPageSnapshot(tab,{scope:"full"}),hits=snapshot.elements.filter((el)=>matchesLocator(el,target));if(needle){let rank=(el)=>{let names=[el.name,el.label??""].map((value)=>value.trim().toLowerCase());return names.includes(needle)?2:names.some((value)=>word.test(value))?1:0};hits.sort((a,b)=>rank(b)-rank(a))}let picked=hits[target.index??0];if(picked){let handles=getFrameHandles(tab,picked.frameIndex);return{label:`${picked.ref} ${picked.role} "${picked.name}"`,frameIndex:picked.frameIndex,session:handles.session,isolated:handles.isolated,cssPath:picked.cssPath,backendNodeId:picked.backendNodeId,ref:picked.ref,element:picked}}}throw Error(`Could not locate target matching ${JSON.stringify(target)}`)}var init_resolver=__esm(()=>{init_extractor()});function sleep2(ms){return new Promise((r)=>setTimeout(r,ms))}function normalizeText(s){return(s??"").replace(/\s+/g," ").trim().toLowerCase()}function isSnapshotRef(target){return typeof target==="string"&&target.trim().startsWith("@")}function buildResolvedFromElement(tab,el){if(el.frameIndex===0)return{label:`${el.ref} ${el.role} "${el.name}"`,frameIndex:0,session:tab.session,isolated:tab.isolated,cssPath:el.cssPath,backendNodeId:el.backendNodeId,ref:el.ref,element:el};let child=tab.getChildFrame(el.frameIndex);if(!child)throw Error(`Frame @f${el.frameIndex} is no longer attached`);return{label:`${el.ref} ${el.role} "${el.name}"`,frameIndex:el.frameIndex,session:child.session,isolated:child.isolated,cssPath:el.cssPath,backendNodeId:el.backendNodeId,ref:el.ref,element:el}}async function reResolveDetachedElement(tab,orig){let scopes=["auto","full"],lastNear=[];for(let scope of scopes){let{snapshot}=await extractPageSnapshot(tab,{scope}),wantRole=normalizeText(orig.role),wantTag=normalizeText(orig.tag),wantName=normalizeText(orig.name),wantPlaceholder=normalizeText(orig.placeholder),wantLabel=normalizeText(orig.label),wantHref=normalizeText(orig.href),exactMatches=[],nearMatches=[];for(let el of snapshot.elements){let elRole=normalizeText(el.role),elTag=normalizeText(el.tag);if(!(wantRole?elRole===wantRole:elTag===wantTag))continue;let elName=normalizeText(el.name),elPh=normalizeText(el.placeholder),elLabel=normalizeText(el.label),matched=!1;if(wantName){if(elName===wantName)matched=!0;else if(elName&&(elName.includes(wantName)||wantName.includes(elName)))nearMatches.push(el)}else if(wantPlaceholder&&elPh===wantPlaceholder)matched=!0;else if(wantLabel&&(elLabel===wantLabel||elName===wantLabel))matched=!0;else if(orig.cssPath&&el.cssPath===orig.cssPath)matched=!0;if(!matched)continue;let score=0;if(el.frameIndex===orig.frameIndex)score+=8;if(elTag===wantTag)score+=4;if(wantHref&&normalizeText(el.href)===wantHref)score+=4;if(wantPlaceholder&&elPh===wantPlaceholder)score+=3;if(orig.type&&el.type===orig.type)score+=2;if(orig.cssPath&&el.cssPath===orig.cssPath)score+=6;exactMatches.push({el,score})}if(exactMatches.length===1)return{status:"resolved",resolved:buildResolvedFromElement(tab,exactMatches[0].el)};if(exactMatches.length>1){exactMatches.sort((a,b)=>b.score-a.score);let topScore=exactMatches[0].score,topGroup=exactMatches.filter((m)=>m.score===topScore);if(topGroup.length===1)return{status:"resolved",resolved:buildResolvedFromElement(tab,topGroup[0].el)};return{status:"ambiguous",candidates:topGroup.slice(0,5).map((m)=>m.el)}}if(nearMatches.length>0)lastNear=nearMatches.slice(0,3)}return{status:"missing",nearMatches:lastNear}}function formatBlockerTagSelector(b){let tag=b.tag||"element",idPart=b.id?`#${b.id}`:"",classPart=b.classes&&b.classes.length>0?`.${b.classes.slice(0,3).join(".")}`:"",rolePart=b.role&&b.role.toLowerCase()!==tag.toLowerCase()?` role="${b.role}"`:"";return`<${tag}${idPart}${classPart}${rolePart}>`}function findMatchingRef(tab,frameIndex,targetCssPath,targetName,candidateCssPaths,candidateText,candidateRole){let targetNormName=normalizeText(targetName);for(let path of candidateCssPaths){if(!path)continue;for(let el of tab.refMap.values()){if(el.frameIndex!==frameIndex)continue;if(targetCssPath&&el.cssPath===targetCssPath)continue;if(el.cssPath===path)return el}}let blockerNormText=normalizeText(candidateText);if(!blockerNormText||blockerNormText.length<2)return;if(targetNormName&&(blockerNormText===targetNormName||blockerNormText.includes(targetNormName)||targetNormName.includes(blockerNormText)))return;let nameMatches=[];for(let el of tab.refMap.values()){if(el.frameIndex!==frameIndex)continue;if(targetCssPath&&el.cssPath===targetCssPath)continue;let elName=normalizeText(el.name);if(!elName)continue;if(targetNormName&&elName===targetNormName)continue;if(elName===blockerNormText){if(!candidateRole||normalizeText(el.role)===normalizeText(candidateRole))nameMatches.push(el)}}return nameMatches.length===1?nameMatches[0]:void 0}async function buildOcclusionError(tab,resolved,b){await extractPageSnapshot(tab,{scope:"auto"}).catch(()=>{});let targetName=resolved.element?.name,blockerEl=findMatchingRef(tab,resolved.frameIndex,resolved.cssPath,targetName,[b.cssPath,b.clickableCssPath],b.clickableName||b.text,b.clickableRole||b.role),tagSpec=formatBlockerTagSelector(b),textPart=b.text?` "${b.text}"`:"",refPart=blockerEl?` [${blockerEl.ref}]`:"",dialogRefs=[],dialogSummary;if(b.dialog){let dTag=formatBlockerTagSelector(b.dialog),dLabel=b.dialog.label?` "${b.dialog.label}"`:"";dialogSummary=`${dTag}${dLabel}`;let seenRefs=new Set;for(let ctrl of b.dialog.controls){let matched=findMatchingRef(tab,resolved.frameIndex,resolved.cssPath,targetName,[ctrl.cssPath],ctrl.name,ctrl.role);if(matched&&!seenRefs.has(matched.ref))seenRefs.add(matched.ref),dialogRefs.push(`${matched.ref} ${matched.role}${matched.name?` "${matched.name}"`:""}`);else if(!matched&&ctrl.name)dialogRefs.push(`${ctrl.role} "${ctrl.name}" (${ctrl.cssPath})`);if(dialogRefs.length>=5)break}}let desc=`${tagSpec}${textPart}${refPart}`;if(b.cssPath&&!b.id)desc+=` (selector: ${b.cssPath})`;if(dialogSummary){let refsSuffix=dialogRefs.length>0?`; actionable refs: ${dialogRefs.join(", ")}`:"";desc+=` [topmost dialog: ${dialogSummary}${refsSuffix}]`}return new OcclusionError(resolved.label,desc,{blockerTag:b.tag,blockerRole:b.role||b.tag,blockerText:b.text||void 0,blockerId:b.id||void 0,blockerClasses:b.classes.length>0?b.classes:void 0,blockerSelector:b.cssPath||void 0,blockerRef:blockerEl?.ref,dialogSummary,dialogRefs:dialogRefs.length>0?dialogRefs:void 0})}function computeStickyScrollNudge(b,box){if(!box||!b.rect||!b.viewport)return 0;if(b.position!=="fixed"&&b.position!=="sticky")return 0;let vh=b.viewport.height;if(b.rect.top<=16&&b.rect.bottom<vh*0.45&&box.y<b.rect.bottom)return-(Math.ceil(b.rect.bottom-box.y)+24);if(b.rect.bottom>=vh-16&&b.rect.top>vh*0.55&&box.y+box.height>b.rect.top)return Math.ceil(box.y+box.height-b.rect.top)+24;return 0}async function ensureActionable(tab,target,opts={}){let timeoutMs=opts.timeoutMs??5000,checkOcclusion=opts.checkOcclusion??!0,requireEditable=opts.requireEditable??!1,disabledWaitMs=opts.disabledTimeoutMs??Math.min(1200,Math.max(300,Math.floor(timeoutMs*0.4))),deadline=Date.now()+timeoutMs,activeResolved=opts.resolved,originalElement=opts.resolved?.element,originalRef=opts.resolved?.ref??(isSnapshotRef(target)?target.trim():void 0),occlusionRetries=0,scrollNudgeY=0,detachRetries=0,reResolvedFromStaleRef=!1,disabledSince=null,lastError="Element not found";while(Date.now()<deadline){let resolved;try{if(resolved=activeResolved??await resolveTarget(tab,target,{allowRefresh:!0}),!originalElement&&resolved.element)originalElement=resolved.element;if(!originalRef&&resolved.ref)originalRef=resolved.ref}catch(err){lastError=err instanceof Error?err.message:String(err),await sleep2(80);continue}if(!resolved.cssPath&&resolved.backendNodeId){try{await resolved.session.send("DOM.scrollIntoViewIfNeeded",{backendNodeId:resolved.backendNodeId},3000).catch(()=>{});let q=(await resolved.session.send("DOM.getBoxModel",{backendNodeId:resolved.backendNodeId},3000)).model?.content;if(q&&q.length>=8){let x=Math.min(q[0],q[2],q[4],q[6]),y=Math.min(q[1],q[3],q[5],q[7]),width=Math.max(q[0],q[2],q[4],q[6])-x,height=Math.max(q[1],q[3],q[5],q[7])-y;if(width>=2&&height>=2){let box={x,y,width,height},pt=jitterPointInRect(box);return{resolved,box,x:pt.x,y:pt.y}}}lastError=`Element ${resolved.label} has zero bounding box`}catch(err){let msg=err instanceof Error?err.message:String(err);if(lastError=msg,/node with given id|could not find node/i.test(msg)&&originalElement&&!reResolvedFromStaleRef){activeResolved=void 0;let outcome=await reResolveDetachedElement(tab,originalElement);if(outcome.status==="resolved"&&outcome.resolved){activeResolved=outcome.resolved,reResolvedFromStaleRef=!0;continue}}}await sleep2(60);continue}if(!resolved.cssPath)throw Error(`Resolved target ${resolved.label} has neither cssPath nor backendNodeId`);let gate=await resolved.isolated.evaluate(`new Promise((resolve) => {
        const selector = ${JSON.stringify(resolved.cssPath)};
        const requireEditable = ${JSON.stringify(requireEditable)};
        const checkOcclusion = ${JSON.stringify(checkOcclusion)};
        const scrollNudgeY = ${JSON.stringify(scrollNudgeY)};

        function cleanText(raw, maxLen) {
          if (!raw) return "";
          const s = String(raw).replace(/\\s+/g, " ").trim();
          return s.length > maxLen ? s.slice(0, maxLen) : s;
        }

        function queryDeep(sel) {
          if (!sel.includes(" >>> ")) {
            try { return document.querySelector(sel); } catch { return null; }
          }
          const parts = sel.split(" >>> ");
          let root = document;
          let el = null;
          for (const part of parts) {
            try { el = root.querySelector(part.trim()); } catch { return null; }
            if (!el) return null;
            root = el.shadowRoot || el;
          }
          return el;
        }

        function computeLocalCssPath(el, rootDoc) {
          if (!el || el.nodeType !== 1) return "";
          if (el.id && /^[A-Za-z_][\\w:-]*$/.test(el.id)) {
            if (rootDoc === document && document.getElementById(el.id) === el) {
              return "#" + CSS.escape(el.id);
            }
            try {
              if (rootDoc.querySelector("#" + CSS.escape(el.id)) === el) {
                return "#" + CSS.escape(el.id);
              }
            } catch {}
          }
          const testId = el.getAttribute("data-testid") || el.getAttribute("data-test-id");
          if (testId) {
            return '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
          }
          const parts = [];
          let cur = el;
          let depth = 0;
          while (cur && cur.nodeType === 1 && depth < 6) {
            let seg = cur.tagName.toLowerCase();
            if (cur.id && /^[A-Za-z_][\\w:-]*$/.test(cur.id)) {
              parts.unshift("#" + CSS.escape(cur.id));
              break;
            }
            const parent = cur.parentElement;
            if (parent) {
              let idx = 1;
              let hasNextSame = false;
              let sib = cur.previousElementSibling;
              while (sib) {
                if (sib.tagName === cur.tagName) idx++;
                sib = sib.previousElementSibling;
              }
              if (idx === 1) {
                let nextSib = cur.nextElementSibling;
                while (nextSib) {
                  if (nextSib.tagName === cur.tagName) { hasNextSame = true; break; }
                  nextSib = nextSib.nextElementSibling;
                }
              }
              if (idx > 1 || hasNextSame) {
                seg += ":nth-of-type(" + idx + ")";
              }
            }
            parts.unshift(seg);
            cur = parent;
            depth++;
          }
          return parts.join(" > ");
        }

        function computeCssPath(el) {
          if (!el || el.nodeType !== 1) return "";
          const segments = [];
          let current = el;
          while (current) {
            const rootNode = current.getRootNode ? current.getRootNode() : document;
            segments.unshift(computeLocalCssPath(current, rootNode && rootNode.querySelectorAll ? rootNode : document));
            if (rootNode && rootNode.host) {
              current = rootNode.host;
            } else {
              break;
            }
          }
          return segments.join(" >>> ");
        }

        function isElVisible(node) {
          if (!node || node.nodeType !== 1) return false;
          if (typeof node.checkVisibility === "function") {
            try {
              if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
            } catch {}
          }
          const r = node.getBoundingClientRect();
          return r.width >= 2 && r.height >= 2;
        }

        function inferRole(node) {
          const explicit = node.getAttribute("role");
          if (explicit) return explicit.toLowerCase();
          const tag = node.tagName;
          if (tag === "A") return "link";
          if (tag === "BUTTON" || tag === "SUMMARY") return "button";
          if (tag === "SELECT") return "combobox";
          if (tag === "TEXTAREA") return "textbox";
          if (tag === "INPUT") {
            const t = (node.type || "text").toLowerCase();
            if (t === "checkbox") return "checkbox";
            if (t === "radio") return "radio";
            if (t === "submit" || t === "button" || t === "reset") return "button";
            if (t === "search") return "searchbox";
            return "textbox";
          }
          return tag.toLowerCase();
        }

        function getShortName(node) {
          const aria = node.getAttribute("aria-label");
          if (aria && aria.trim()) return cleanText(aria, 70);
          const labelledBy = node.getAttribute("aria-labelledby");
          if (labelledBy) {
            const txt = labelledBy.split(/\\s+/).map(id => document.getElementById(id)?.textContent || "").join(" ");
            const cleaned = cleanText(txt, 70);
            if (cleaned) return cleaned;
          }
          if (node.id) {
            const lbl = document.querySelector('label[for="' + CSS.escape(node.id) + '"]');
            if (lbl && lbl.textContent) {
              const lt = cleanText(lbl.textContent, 70);
              if (lt) return lt;
            }
          }
          const title = node.getAttribute("title");
          const txt = cleanText(node.innerText || node.textContent || "", 70);
          return txt || cleanText(title || node.placeholder || node.name || "", 70);
        }

        function getClasses(node) {
          if (!node || !node.classList) return [];
          return Array.from(node.classList).filter((c) => c && c.length <= 40).slice(0, 3);
        }

        function collectValidationHints(control) {
          const hints = [];
          const seen = new Set();
          const controlText = cleanText(control.innerText || control.textContent || "", 80).toLowerCase();
          const addHint = (text) => {
            const t = cleanText(text, 90);
            if (!t || t.length < 2) return;
            const low = t.toLowerCase();
            if (low === controlText || seen.has(low)) return;
            seen.add(low);
            hints.push(t);
          };

          const refIds = ((control.getAttribute("aria-errormessage") || "") + " " + (control.getAttribute("aria-describedby") || "")).trim();
          if (refIds) {
            for (const id of refIds.split(/\\s+/)) {
              const node = id ? document.getElementById(id) : null;
              if (node && isElVisible(node)) addHint(node.innerText || node.textContent);
            }
          }
          const ctrlTitle = control.getAttribute("title");
          if (ctrlTitle) addHint(ctrlTitle);

          const scope =
            control.closest('form, dialog, [role="dialog"], [role="alertdialog"]') ||
            (control.parentElement && control.parentElement.parentElement) ||
            control.parentElement;

          if (scope) {
            const alertNodes = scope.querySelectorAll(
              '[role="alert"], [aria-live="assertive"], [aria-live="polite"], .error, .error-message, .invalid-feedback, .field-error, [data-error]'
            );
            for (const n of alertNodes) {
              if (hints.length >= 4) break;
              if (n === control || !isElVisible(n)) continue;
              addHint(n.innerText || n.textContent);
            }

            const fields = scope.querySelectorAll("input, textarea, select, [aria-invalid='true'], [aria-required='true']");
            for (const f of fields) {
              if (hints.length >= 4) break;
              if (f === control || !isElVisible(f)) continue;
              const fName = getShortName(f) || f.getAttribute("placeholder") || f.getAttribute("name") || f.tagName.toLowerCase();
              const isAriaInvalid = f.getAttribute("aria-invalid") === "true";
              const vMsg = typeof f.validationMessage === "string" ? f.validationMessage.trim() : "";
              const isReq = Boolean(f.required) || f.getAttribute("aria-required") === "true";
              const t = (f.type || "").toLowerCase();
              const isUncheckedReq = isReq && (t === "checkbox" || t === "radio") && !f.checked;
              const isEmptyReq = isReq && t !== "checkbox" && t !== "radio" && !String(f.value || "").trim();

              if (isAriaInvalid) {
                addHint('Invalid field "' + fName + '"' + (vMsg ? ": " + vMsg : ""));
              } else if (isUncheckedReq) {
                addHint('Required unchecked: "' + fName + '"');
              } else if (isEmptyReq) {
                addHint('Required empty: "' + fName + '"');
              } else if (vMsg) {
                addHint('"' + fName + '": ' + vMsg);
              }
            }
          }
          return hints.slice(0, 4);
        }

        function describeTopmostDialog(blockerEl) {
          let dlg = blockerEl && typeof blockerEl.closest === "function"
            ? blockerEl.closest('dialog[open], [role="dialog"], [role="alertdialog"]')
            : null;
          if (!dlg) {
            const dialogs = Array.from(
              document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], [role="dialog"]')
            ).reverse();
            dlg = dialogs.find((d) => isElVisible(d)) || null;
          }
          if (!dlg || !isElVisible(dlg)) return undefined;

          const heading = dlg.querySelector("h1, h2, h3, [role='heading']");
          const label =
            cleanText(dlg.getAttribute("aria-label") || "", 70) ||
            (heading ? cleanText(heading.innerText || heading.textContent, 70) : "") ||
            cleanText(dlg.innerText || "", 70);

          const controls = [];
          const candidates = dlg.querySelectorAll(
            'button, a[href], input, select, textarea, [role="button"], [role="link"], [tabindex="0"]'
          );
          for (const c of candidates) {
            if (controls.length >= 6) break;
            if (!isElVisible(c)) continue;
            const name = getShortName(c);
            const role = inferRole(c);
            if (!name && c.tagName !== "INPUT" && c.tagName !== "SELECT" && c.tagName !== "TEXTAREA") continue;
            controls.push({
              cssPath: computeCssPath(c),
              role,
              name,
            });
          }

          return {
            tag: dlg.tagName.toLowerCase(),
            role: dlg.getAttribute("role") || dlg.tagName.toLowerCase(),
            id: dlg.id || "",
            classes: getClasses(dlg),
            label,
            controls,
          };
        }

        const el = queryDeep(selector);
        if (!el || !el.isConnected) {
          return resolve({ ok: false, reason: "Element not attached in DOM", detached: true });
        }

        if (typeof el.checkVisibility === "function") {
          try {
            if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
              return resolve({ ok: false, reason: "Element is not visible" });
            }
          } catch {}
        }

        const nativeDisabled = Boolean(el.disabled) || (typeof el.matches === "function" && el.matches(":disabled"));
        const ariaDisabled = el.getAttribute("aria-disabled") === "true";
        if (nativeDisabled || ariaDisabled) {
          const kind = nativeDisabled && ariaDisabled
            ? 'disabled + aria-disabled="true"'
            : nativeDisabled
              ? "disabled"
              : 'aria-disabled="true"';
          return resolve({
            ok: false,
            reason: "Element is disabled",
            disabledInfo: {
              kind,
              hints: collectValidationHints(el),
            },
          });
        }

        if (requireEditable && el.readOnly) {
          return resolve({ ok: false, reason: "Element is read-only" });
        }

        try {
          el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        } catch {}

        if (scrollNudgeY !== 0) {
          try {
            let scrolled = false;
            let cur = el.parentElement;
            while (cur && cur !== document.body && cur !== document.documentElement) {
              const st = getComputedStyle(cur);
              if ((st.overflowY === "auto" || st.overflowY === "scroll") && cur.scrollHeight > cur.clientHeight) {
                cur.scrollTop += scrollNudgeY;
                scrolled = true;
                break;
              }
              cur = cur.parentElement;
            }
            if (!scrolled) window.scrollBy(0, scrollNudgeY);
          } catch {}
        }

        // 2-rAF stability check (<= 2px tolerance)
        requestAnimationFrame(() => {
          if (!el.isConnected) {
            return resolve({ ok: false, reason: "Element not attached in DOM", detached: true });
          }
          const r1 = el.getBoundingClientRect();
          if (r1.width < 2 || r1.height < 2) {
            return resolve({ ok: false, reason: "Element has zero size" });
          }
          requestAnimationFrame(() => {
            if (!el.isConnected) {
              return resolve({ ok: false, reason: "Element not attached in DOM", detached: true });
            }
            const r2 = el.getBoundingClientRect();
            const stable =
              Math.abs(r2.x - r1.x) <= 2 &&
              Math.abs(r2.y - r1.y) <= 2 &&
              Math.abs(r2.width - r1.width) <= 2 &&
              Math.abs(r2.height - r1.height) <= 2;

            if (!stable) {
              return resolve({ ok: false, reason: "Element is still animating / shifting" });
            }

            const box = {
              x: Math.round(r2.x),
              y: Math.round(r2.y),
              width: Math.round(r2.width),
              height: Math.round(r2.height),
            };

            const active = el.getRootNode().activeElement;
            const focusedContentEditable = requireEditable && el.isContentEditable &&
              (active === el || (active?.isContentEditable && active.contains(el) &&
                el.contains(document.getSelection()?.focusNode)));

            if (!checkOcclusion) {
              return resolve({
                ok: true,
                focusedContentEditable,
                box,
                point: { x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2) },
              });
            }

            // Test center + 4 inset points to survive minor edge overlap
            const insetX = Math.min(r2.width * 0.25, 10);
            const insetY = Math.min(r2.height * 0.25, 8);
            const candidates = [
              { x: r2.x + r2.width / 2, y: r2.y + r2.height / 2 },
              { x: r2.x + insetX, y: r2.y + insetY },
              { x: r2.x + r2.width - insetX, y: r2.y + insetY },
              { x: r2.x + insetX, y: r2.y + r2.height - insetY },
              { x: r2.x + r2.width - insetX, y: r2.y + r2.height - insetY },
            ];

            function isSameOrInside(topEl, targetEl) {
              if (!topEl) return false;
              if (topEl === targetEl) return true;
              if (targetEl.contains(topEl) || topEl.contains(targetEl)) {
                if (targetEl.contains(topEl)) return true;
                if (topEl.tagName === "LABEL" && topEl.contains(targetEl)) return true;
              }
              let root = targetEl.getRootNode && targetEl.getRootNode();
              while (root && root.host) {
                if (root.host === topEl) return true;
                root = root.host.getRootNode && root.host.getRootNode();
              }
              return false;
            }

            let blocker = null;
            let inViewportCount = 0;
            for (const pt of candidates) {
              if (pt.x < 0 || pt.y < 0 || pt.x > window.innerWidth || pt.y > window.innerHeight) continue;
              inViewportCount++;
              const stack = document.elementsFromPoint(pt.x, pt.y);
              const top = stack[0] || null;
              let pierced = top;
              for (
                let d = 0;
                d < 6 && pierced && pierced.shadowRoot && typeof pierced.shadowRoot.elementsFromPoint === "function";
                d++
              ) {
                const inner = pierced.shadowRoot.elementsFromPoint(pt.x, pt.y)[0];
                if (!inner || inner === pierced) break;
                pierced = inner;
              }
              if (isSameOrInside(pierced, el) || (pierced === top && isSameOrInside(top, el))) {
                return resolve({
                  ok: true,
                  focusedContentEditable,
                  box,
                  point: { x: Math.round(pt.x), y: Math.round(pt.y) },
                });
              }
              if (!blocker && (pierced || top)) blocker = pierced || top;
            }

            if (inViewportCount === 0) {
              return resolve({
                ok: false,
                reason: "offscreen",
                box,
                offscreenInfo: {
                  x: box.x,
                  y: box.y,
                  width: box.width,
                  height: box.height,
                  vw: window.innerWidth,
                  vh: window.innerHeight,
                },
              });
            }

            const bTag = blocker ? blocker.tagName.toLowerCase() : "unknown";
            const bRole = blocker ? (blocker.getAttribute("role") || "") : "";
            const bText = blocker
              ? cleanText(blocker.innerText || blocker.getAttribute("aria-label") || blocker.getAttribute("title") || "", 80)
              : "";
            const bId = blocker && blocker.id ? blocker.id : "";
            const bClasses = blocker ? getClasses(blocker) : [];
            const bCssPath = blocker ? computeCssPath(blocker) : "";
            const clickableAncestor =
              blocker && typeof blocker.closest === "function"
                ? blocker.closest('button, a[href], input, select, textarea, [role="button"], [role="link"], [role="menuitem"], [role="tab"]')
                : null;
            const bStylePos = blocker ? (getComputedStyle(blocker).position || "") : "";
            const bRectRaw = blocker ? blocker.getBoundingClientRect() : null;

            return resolve({
              ok: false,
              reason: "occluded",
              box,
              occludedBy: {
                tag: bTag,
                role: bRole,
                id: bId,
                classes: bClasses,
                text: bText,
                cssPath: bCssPath,
                clickableCssPath: clickableAncestor ? computeCssPath(clickableAncestor) : undefined,
                clickableRole: clickableAncestor ? inferRole(clickableAncestor) : undefined,
                clickableName: clickableAncestor ? getShortName(clickableAncestor) : undefined,
                position: bStylePos,
                rect: bRectRaw
                  ? {
                      top: Math.round(bRectRaw.top),
                      bottom: Math.round(bRectRaw.bottom),
                      left: Math.round(bRectRaw.left),
                      right: Math.round(bRectRaw.right),
                      width: Math.round(bRectRaw.width),
                      height: Math.round(bRectRaw.height),
                    }
                  : undefined,
                viewport: { width: window.innerWidth, height: window.innerHeight },
                dialog: describeTopmostDialog(blocker),
              },
            });
          });
        });
      })`,{timeoutMs:4000});if(gate.ok&&gate.box&&gate.point){let pt=gate.box.width>16&&gate.box.height>12?{x:Math.max(gate.box.x+2,Math.min(gate.box.x+gate.box.width-2,Math.round(gate.point.x+(Math.random()-0.5)*4))),y:Math.max(gate.box.y+2,Math.min(gate.box.y+gate.box.height-2,Math.round(gate.point.y+(Math.random()-0.5)*4)))}:gate.point,frame=tab.getChildFrame(resolved.frameIndex);if(frame?.localChild){let{backendNodeId}=await frame.session.send("DOM.getFrameOwner",{frameId:frame.frameId}),{model}=await frame.session.send("DOM.getBoxModel",{backendNodeId});pt.x+=model.content[0],pt.y+=model.content[1],gate.box.x+=model.content[0],gate.box.y+=model.content[1]}return{resolved,focusedContentEditable:gate.focusedContentEditable,box:gate.box,x:pt.x,y:pt.y}}if(gate.detached||gate.reason==="Element not attached in DOM"){if(activeResolved=void 0,lastError="Element not attached in DOM",isSnapshotRef(target)&&originalElement){if(detachRetries++,detachRetries===1&&!reResolvedFromStaleRef&&Date.now()+140<deadline){activeResolved=resolved,await sleep2(140);continue}if(!reResolvedFromStaleRef){let outcome=await reResolveDetachedElement(tab,originalElement);if(outcome.status==="missing"&&Date.now()+250<deadline)await sleep2(250),outcome=await reResolveDetachedElement(tab,originalElement);if(outcome.status==="resolved"&&outcome.resolved){activeResolved=outcome.resolved,reResolvedFromStaleRef=!0,disabledSince=null,occlusionRetries=0,scrollNudgeY=0;continue}if(outcome.status==="ambiguous"&&outcome.candidates){let list=outcome.candidates.map((c)=>`${c.ref} ${c.role}${c.name?` "${c.name}"`:""}`);throw new StaleRefError(originalRef??target,`Stale ref ${originalRef??target} (${originalElement.role}${originalElement.name?` "${originalElement.name}"`:""}) detached from DOM; found ${list.length} matching candidates after refresh: ${list.join(", ")}. Call browser_inspect or use a more specific target.`,list)}let nearList=(outcome.nearMatches??[]).map((c)=>`${c.ref} ${c.role}${c.name?` "${c.name}"`:""}`),nearSuffix=nearList.length>0?` Similar elements now present: ${nearList.join(", ")}.`:"";throw new StaleRefError(originalRef??target,`Stale ref ${originalRef??target} (${originalElement.role}${originalElement.name?` "${originalElement.name}"`:""}) detached from DOM and is no longer present on the page.${nearSuffix} Call browser_inspect to refresh refs.`,nearList.length>0?nearList:void 0)}throw new StaleRefError(originalRef??target,`Stale ref ${originalRef??target} (${originalElement.role}${originalElement.name?` "${originalElement.name}"`:""}) detached again after automatic re-resolution. Call browser_inspect to refresh refs.`)}await sleep2(80);continue}if(gate.reason==="occluded"&&gate.occludedBy){if(occlusionRetries===0&&Date.now()+180<deadline){occlusionRetries++,scrollNudgeY=computeStickyScrollNudge(gate.occludedBy,gate.box),await sleep2(160);continue}throw await buildOcclusionError(tab,resolved,gate.occludedBy)}if(gate.reason==="offscreen"&&gate.offscreenInfo){let o=gate.offscreenInfo;lastError=`Element is outside viewport (rect ${o.x},${o.y} ${o.width}x${o.height} vs viewport ${o.vw}x${o.vh})`,await sleep2(120);continue}if(gate.reason==="Element is disabled"){if(disabledSince===null)disabledSince=Date.now();let waitedMs=Date.now()-disabledSince;if(waitedMs<disabledWaitMs&&Date.now()+80<deadline){await sleep2(80);continue}let kind=gate.disabledInfo?.kind??"disabled",hints=gate.disabledInfo?.hints??[],hintsSuffix=hints.length>0?`. Validation hints: ${hints.join("; ")}`:". Check prerequisite form fields or page state before retrying.";throw new DisabledElementError(resolved.label,`${resolved.label}: Element is disabled (${kind}, waited ${waitedMs}ms)${hintsSuffix}`,hints)}if(gate.reason==="Element is read-only")throw Error(`${resolved.label}: ${gate.reason}`);disabledSince=null,lastError=gate.reason??"Actionability check failed",await sleep2(55)}throw Error(`Timed out after ${timeoutMs}ms waiting for ${JSON.stringify(target)}: ${lastError}`)}var OcclusionError,StaleRefError,DisabledElementError;var init_actionability=__esm(()=>{init_input();init_extractor();init_resolver();OcclusionError=class OcclusionError extends Error{targetLabel;blockerDescription;details;constructor(targetLabel,blockerDescription,details){super(`Target ${targetLabel} is occluded by ${blockerDescription}`);this.targetLabel=targetLabel;this.blockerDescription=blockerDescription;this.details=details;this.name="OcclusionError"}};StaleRefError=class StaleRefError extends Error{ref;candidates;constructor(ref,message,candidates){super(message);this.ref=ref;this.candidates=candidates;this.name="StaleRefError"}};DisabledElementError=class DisabledElementError extends Error{targetLabel;validationHints;constructor(targetLabel,message,validationHints){super(message);this.targetLabel=targetLabel;this.validationHints=validationHints;this.name="DisabledElementError"}}});function elementKey(el){let base=`${el.frameIndex}|${el.role}|${el.tag}|${el.cssPath||""}|${el.href||""}|${el.placeholder||""}`;return el.cssPath?base:`${base}|${el.name.slice(0,60)}`}function formatElementLine(el){let parts=[el.ref,el.role];if(el.name)parts.push(`"${truncate(el.name,90)}"`);if(el.placeholder&&el.placeholder!==el.name)parts.push(`placeholder="${truncate(el.placeholder,50)}"`);if(el.value!==void 0&&el.value!==""&&el.type!=="password")parts.push(`val="${truncate(el.value,60)}"`);else if(el.type==="password"&&el.value)parts.push('val="***"');if(el.href)parts.push(`-> ${truncate(el.href,90)}`);let flags=[];if(el.disabled)flags.push("disabled");if(el.checked===!0)flags.push("checked");if(el.selected===!0)flags.push("selected");if(el.expanded===!0)flags.push("expanded");if(el.expanded===!1)flags.push("collapsed");if(el.required)flags.push("required");if(el.nonAriaClickable)flags.push("clickable");if(flags.length>0)parts.push(`[${flags.join(",")}]`);return parts.join(" ")}function truncate(s,max){let clean=s.replace(/\s+/g," ").trim();if(clean.length<=max)return clean;return`${clean.slice(0,max-1)}…`}function renderDigest(snap,maxChars=6000){let lines=[];if(lines.push(`# ${snap.title||"(untitled)"} | ${snap.url}`),snap.collapsedSummary.length>0)lines.push(`[collapsed: ${snap.collapsedSummary.join(", ")} — inspect(scope="full") to expand]`);if(snap.webMcpTools.length>0){let names=snap.webMcpTools.map((t)=>`${t.name}${t.description?` (${truncate(t.description,50)})`:""}`).join("; ");lines.push(`[WebMCP tools: ${names}]`)}for(let alert of snap.alerts.slice(0,5))lines.push(`! alert "${truncate(alert,140)}"`);for(let h of snap.headings.slice(0,12))lines.push(`${h.level} "${truncate(h.text,100)}"`);let charCount=lines.reduce((acc,l)=>acc+l.length+1,0),omitted=0;for(let el of snap.elements){let line=formatElementLine(el);if(charCount+line.length+1>maxChars-80){omitted++;continue}lines.push(line),charCount+=line.length+1}if(omitted>0)lines.push(`... (+${omitted} more elements truncated at max_chars=${maxChars})`);return lines.join(`
`)}function renderDiff(prev,next,ctx={},maxChars=6000){if(!prev){let extras=renderExtras(ctx),body=renderDigest(next,Math.max(500,maxChars-extras.length));return extras?`${extras}
${body}`:body}let lines=[];if(prev.url!==next.url)lines.push(`URL: ${prev.url} -> ${next.url}`);if(prev.title!==next.title)lines.push(`TITLE: "${truncate(next.title,100)}"`);let extraText=renderExtras(ctx);if(extraText)lines.push(extraText);let prevAlerts=new Set(prev.alerts);for(let a of next.alerts)if(!prevAlerts.has(a))lines.push(`+ alert "${truncate(a,140)}"`);if(isMajorNavigation(prev.url,next.url)){let header=lines.join(`
`),budget=Math.max(800,maxChars-header.length-4),digest=renderDigest(next,budget);return header?`${header}
${digest}`:digest}let prevMap=new Map,prevOrder=[];for(let el of prev.elements){let k=elementKey(el),suffix=0;while(prevMap.has(k))k=`${elementKey(el)}#${++suffix}`;prevMap.set(k,el),prevOrder.push(k)}let nextMap=new Map,added=[],changed=[],unchanged=0;for(let el of next.elements){let k=elementKey(el),suffix=0;while(nextMap.has(k))k=`${elementKey(el)}#${++suffix}`;nextMap.set(k,el);let oldEl=prevMap.get(k);if(!oldEl)added.push(el);else if(hasMeaningfulChange(oldEl,el))changed.push({prev:oldEl,next:el});else unchanged++}let removed=[];for(let k of prevOrder)if(!nextMap.has(k))removed.push(prevMap.get(k));let prevHeadings=new Set(prev.headings.map((h)=>`${h.level}:${h.text}`));for(let h of next.headings)if(!prevHeadings.has(`${h.level}:${h.text}`))lines.push(`+ ${h.level} "${truncate(h.text,100)}"`);if(added.length+removed.length+changed.length===0)return lines.push(`DIFF (0 changed, ${unchanged} unchanged)`),lines.join(`
`);lines.push(`DIFF (+${added.length} -${removed.length} ~${changed.length}, ${unchanged} unchanged):`);let chars=lines.reduce((a,l)=>a+l.length+1,0),omitted=0,pushLine=(l)=>{if(chars+l.length+1>maxChars-80){omitted++;return}lines.push(l),chars+=l.length+1};for(let c of changed)pushLine(`~ ${formatElementLine(c.next)}`);for(let a of added)pushLine(`+ ${formatElementLine(a)}`);for(let r of removed)pushLine(`- ${formatElementLine(r)}`);if(omitted>0)lines.push(`... (+${omitted} more diff entries truncated at max_chars=${maxChars})`);return lines.join(`
`)}function renderExtras(ctx){let parts=[];if(ctx.dialogs)for(let d of ctx.dialogs)parts.push(`DIALOG ${d}`);if(ctx.popups)for(let p of ctx.popups)parts.push(`POPUP OPENED: tab_id=${p.tabId} url=${p.url}`);if(ctx.downloads)for(let dl of ctx.downloads){let sizeStr=dl.sizeBytes!==void 0?`${(dl.sizeBytes/1024).toFixed(1)} KB`:"unknown size",hashStr=dl.sha256?`, sha256:${dl.sha256.slice(0,12)}...`:"";parts.push(`DOWNLOAD COMPLETED: ${dl.path??dl.filename} (${sizeStr}${hashStr})`)}return parts.join(`
`)}function hasMeaningfulChange(a,b){return a.name!==b.name||a.value!==b.value||a.disabled!==b.disabled||a.checked!==b.checked||a.selected!==b.selected||a.expanded!==b.expanded||a.href!==b.href}function isMajorNavigation(prevUrl,nextUrl){if(prevUrl===nextUrl)return!1;try{let a=new URL(prevUrl),b=new URL(nextUrl);if(a.origin!==b.origin)return!0;if(a.pathname!==b.pathname)return!0;return!1}catch{return!0}}async function lookup(tab,target){let{session,cssPath,backendNodeId}=target,describe=async(id)=>(await session.send("DOM.describeNode",{...id,depth:0})).node;if(backendNodeId)return describe({backendNodeId});if(!cssPath)return;let frame=tab.getChildFrame(target.frameIndex);if(target.frameIndex&&!frame)throw Error(`Frame @f${target.frameIndex} detached`);if(frame?.localChild||cssPath.includes(" >>> ")){let contextId=await target.isolated.getContextId(),{result,exceptionDetails}=await session.send("Runtime.evaluate",{contextId,expression:`(() => {
        let root = document, el;
        for (const selector of ${JSON.stringify(cssPath.split(" >>> "))}) {
          el = root?.querySelector(selector);
          if (!el) return null;
          root = el.shadowRoot;
        }
        return el;
      })()`});if(exceptionDetails)throw Error(`Invalid upload selector: ${cssPath}`);let objectId=result.objectId;if(!objectId)return;try{return await describe({objectId})}finally{await session.send("Runtime.releaseObject",{objectId},3000).catch(()=>{})}}let{root}=await session.send("DOM.getDocument",{depth:0}),{nodeId}=await session.send("DOM.querySelector",{nodeId:root.nodeId,selector:cssPath});if(nodeId)return describe({nodeId})}async function resolveUpload(tab,spec){let target=await resolveTarget(tab,spec),node=await lookup(tab,target);if(node)return{target,node};if(typeof spec==="string"?!spec.trim().startsWith("@"):!!spec.css){let frames=await tab.childFrames(),hits=(await Promise.all(frames.map(async(frame)=>{let candidate={...target,...frame};try{let match=await lookup(tab,candidate);if(match)return{target:candidate,node:match}}catch(err){if(tab.getChildFrame(frame.frameIndex))throw err}}))).filter((hit)=>hit!==void 0);if(hits.length>1)throw Error("Upload selector matches multiple frames. Specify an exact frame ref.");if(hits[0])return hits[0];let generic=/^input\s*\[\s*type\s*=\s*["']?file["']?\s*\]$/i.test(target.cssPath);if(generic||typeof spec==="string"){let{snapshot}=await extractPageSnapshot(tab,{scope:"full"}),buttons=snapshot.elements.filter((el)=>el.role==="button"&&!el.disabled&&(generic?/^(browse|choose files?|select files?)(…|\.\.\.)?$/i.test(el.name):el.name.toLowerCase()===target.cssPath.toLowerCase()));if(buttons.length>1)throw Error("Multiple upload buttons found. Specify an exact frame ref.");if(buttons[0]){let trigger=await resolveTarget(tab,buttons[0].ref),button=await lookup(tab,trigger);if(button)return{target:trigger,node:button}}}}throw Error(`Could not resolve file input or chooser for ${target.label}. Specify the Browse button ref.`)}async function interceptChooser(session,frameId,click,timeoutMs=5000){let finish,opened=new Promise((resolve)=>{finish=resolve}),armed=!1,off=session.on("Page.fileChooserOpened",(event)=>{if(!armed||event.frameId!==frameId)return;finish(typeof event.backendNodeId==="number"?event.backendNodeId:void 0)}),timer;try{await session.send("Page.setInterceptFileChooserDialog",{enabled:!0},3000),armed=!0,await click(),timer=setTimeout(()=>finish(void 0),timeoutMs);let id=await opened;if(!id)throw Error("No file input chooser opened for the selected trigger");return id}finally{clearTimeout(timer),off(),await session.send("Page.setInterceptFileChooserDialog",{enabled:!1},3000).catch(()=>{})}}async function uploadFiles(tab,spec,files){let{target,node}=await resolveUpload(tab,spec),attrs=node.attributes??[],typeIndex=attrs.findIndex((key,i)=>i%2===0&&key==="type"),inputType=typeIndex<0?"":attrs[typeIndex+1]?.toLowerCase(),isFile=node.localName==="input"&&inputType==="file",backendNodeId=node.backendNodeId;if(!isFile){if(node.localName==="input"&&inputType!=="button")throw Error(`${target.label} is not a file input or button`);let point=await ensureActionable(tab,spec,{resolved:target}),frameId=await target.isolated.getMainFrameId();backendNodeId=await interceptChooser(target.session,frameId,()=>dispatchClick(target.session,point.x,point.y))}return await target.session.send("DOM.setFileInputFiles",{backendNodeId,files}),target.label}var init_upload=__esm(()=>{init_input();init_actionability();init_extractor();init_resolver()});function sleep3(ms){return new Promise((r)=>setTimeout(r,ms))}async function waitForSmartSettle(tab,opts={}){let maxSettleMs=Math.max(100,Math.min(opts.maxSettleMs??1500,1e4)),quietMs=opts.quietMs??120,t0=performance.now(),deadline=Date.now()+maxSettleMs,netDeadline=Date.now()+Math.floor(maxSettleMs*0.65);while(Date.now()<netDeadline){if(tab.network.getActiveSettleCount()===0)break;await sleep3(30)}let remaining=Math.max(80,deadline-Date.now());try{let settled=await tab.isolated.evaluate(`new Promise((resolve) => {
        const quiet = ${quietMs};
        const maxWait = ${remaining};
        let quietTimer = null;
        let done = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          clearTimeout(quietTimer);
          clearTimeout(hardTimer);
          try { obs.disconnect(); } catch {}
          resolve(ok);
        };
        const reset = () => {
          clearTimeout(quietTimer);
          quietTimer = setTimeout(() => finish(true), quiet);
        };
        const obs = new MutationObserver(() => reset());
        if (document.documentElement) {
          obs.observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: false,
            attributeFilter: ["class", "style", "disabled", "aria-busy", "aria-expanded", "hidden"],
          });
        }
        const hardTimer = setTimeout(() => finish(false), maxWait);
        reset();
      })`,{timeoutMs:remaining+1500});return{settledMs:Math.round(performance.now()-t0),timedOut:!settled}}catch{return await sleep3(Math.min(120,remaining)),{settledMs:Math.round(performance.now()-t0),timedOut:!1}}}import{writeFileSync as writeFileSync2}from"node:fs";function sleep4(ms){return new Promise((r)=>setTimeout(r,ms))}async function waitForPageLoad(tab,waitUntil="load",timeoutMs=15000){let eventName=waitUntil==="domcontentloaded"?"Page.domContentEventFired":"Page.loadEventFired";if(await new Promise((resolve)=>{let done=!1,finish=()=>{if(done)return;done=!0,clearTimeout(timer),unsub(),resolve()},unsub=tab.session.on(eventName,()=>finish()),timer=setTimeout(finish,timeoutMs)}),waitUntil==="quiet")await waitForSmartSettle(tab,{maxSettleMs:2000})}async function focusResolvedElement(tab,cssPath,backendNodeId,session=tab.session,isolated=tab.isolated){if(backendNodeId){await session.send("DOM.focus",{backendNodeId},3000).catch(()=>{});return}if(!cssPath)return;await isolated.evaluate(`(() => {
        const sel = ${JSON.stringify(cssPath)};
        let el = null;
        if (sel.includes(" >>> ")) {
          let root = document;
          for (const part of sel.split(" >>> ")) {
            el = root.querySelector(part.trim());
            if (!el) break;
            root = el.shadowRoot || el;
          }
        } else {
          el = document.querySelector(sel);
        }
        if (el && typeof el.focus === "function") el.focus();
      })()`).catch(()=>{})}function formatCapturedNet(tab,spec,sinceMs){let entry=tab.network.latestMatching(spec.url_pattern,sinceMs);if(!entry)return`NET: No captured XHR/fetch matching /${spec.url_pattern}/`;let maxItems=spec.max_items??20,maxChars=spec.max_chars??4000,bodyStr;if(entry.json!==void 0){let out=spec.pick?projectJson(entry.json,spec.pick,maxItems):summarizeJsonShape(entry.json);bodyStr=JSON.stringify(out,null,2)}else bodyStr=entry.bodyText??"(empty body)";if(bodyStr.length>maxChars)bodyStr=`${bodyStr.slice(0,maxChars-30)}
... (truncated at ${maxChars} chars)`;return`NET [#${entry.index} ${entry.status} ${entry.method} ${entry.url} (${entry.durationMs}ms)]:
${bodyStr}`}function formatTargetSpec(target){if(typeof target==="string")return target;if(target.css)return`css(${target.css})`;let parts=[];if(target.role)parts.push(target.role);if(target.name)parts.push(`"${target.name}"`);if(target.placeholder)parts.push(`placeholder="${target.placeholder}"`);if(target.label)parts.push(`label="${target.label}"`);if(target.text)parts.push(`text="${target.text}"`);if(target.index!==void 0)parts.push(`#${target.index}`);return parts.length>0?parts.join(" "):JSON.stringify(target)}function describeActStep(step){switch(step.op){case"goto":return`goto ${step.url}`;case"click":case"dblclick":case"hover":case"type":case"type_secret":case"select":case"upload":return`${step.op} ${formatTargetSpec(step.target)}`;case"click_xy":case"dblclick_xy":return`${step.op}(${step.x},${step.y})`;case"drag":return`drag ${Array.isArray(step.from)?`(${step.from[0]},${step.from[1]})`:formatTargetSpec(step.from)} -> ${Array.isArray(step.to)?`(${step.to[0]},${step.to[1]})`:formatTargetSpec(step.to)}`;case"press":return`press ${step.key}`;case"scroll":return`scroll ${step.direction??"down"}`;case"wait":return`wait${step.text?` text="${step.text}"`:step.selector?` selector="${step.selector}"`:step.url_contains?` url="${step.url_contains}"`:step.ms!==void 0?` ${step.ms}ms`:""}`;case"wait_net":case"capture_net":return`${step.op} /${step.url_pattern}/`;case"wait_download":return`wait_download${step.filename_pattern?` /${step.filename_pattern}/`:""}`;case"extract":return`extract ${step.selector??step.mode??"text"}`;case"eval":return"eval";default:return step.op}}async function executeAct(lifecycle,input,mcpSessionId){if(!Array.isArray(input.steps)||input.steps.length===0)return{text:"Error: browser_act requires a non-empty steps array.",isError:!0};let tab=await lifecycle.resolveTab({tabId:input.tab_id,mcpSessionId,mode:input.mode});return tab.enqueue(async()=>{let t0=performance.now(),batchStartMs=Date.now(),redactor=new SecretRedactor,redactAll=(s)=>tab.secretRedactor.redact(redactor.redact(s)),prevSnapshot=tab.lastSnapshot,stepSummaries=[],inlineOutputs=[],capturedImage,settleMs=input.settle_ms??1500,maxChars=input.max_chars??6000;if(input.on_dialog)tab.nextDialogPolicy={action:input.on_dialog.action,promptText:input.on_dialog.prompt_text};let currentStepDesc="";try{for(let i=0;i<input.steps.length;i++){let step=input.steps[i];currentStepDesc=describeActStep(step);let st0=performance.now();switch(step.op){case"goto":{let safeUrl=assertSafeNavigationUrl(step.url),waitUntil=step.wait_until??"load",loadPromise=waitForPageLoad(tab,waitUntil,18000),nav=await tab.session.send("Page.navigate",{url:safeUrl});if(nav.errorText)throw Error(`Navigation failed (${nav.errorText}): ${safeUrl}`);if(tab.url=safeUrl,await loadPromise,waitUntil!=="domcontentloaded")await waitForSmartSettle(tab,{maxSettleMs:Math.min(settleMs,1200)});stepSummaries.push(`goto ${safeUrl} (${Math.round(performance.now()-st0)}ms)`);break}case"back":case"forward":{let hist=await tab.session.send("Page.getNavigationHistory"),nextIdx=step.op==="back"?hist.currentIndex-1:hist.currentIndex+1,targetEntry=hist.entries[nextIdx];if(!targetEntry)throw Error(`Cannot navigate ${step.op}: no history entry`);let loadP=waitForPageLoad(tab,"load",12000);await tab.session.send("Page.navigateToHistoryEntry",{entryId:targetEntry.id}),await loadP,await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`${step.op} -> ${targetEntry.url} (${Math.round(performance.now()-st0)}ms)`);break}case"reload":{let loadP=waitForPageLoad(tab,"load",15000);await tab.session.send("Page.reload",{ignoreCache:Boolean(step.ignore_cache)}),await loadP,await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`reload (${Math.round(performance.now()-st0)}ms)`);break}case"dblclick":case"click":{let act=await ensureActionable(tab,step.target);await dispatchClick(act.resolved.session,act.x,act.y,{button:step.button,double:step.op==="dblclick"||step.double}),await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`${step.op} ${act.resolved.label} (${Math.round(performance.now()-st0)}ms)`);break}case"dblclick_xy":case"click_xy":{await dispatchClick(tab.session,step.x,step.y,{button:step.button,double:step.op==="dblclick_xy"||step.double}),await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`${step.op}(${step.x},${step.y}) (${Math.round(performance.now()-st0)}ms)`);break}case"hover":{let act=await ensureActionable(tab,step.target);await dispatchHover(act.resolved.session,act.x,act.y),await sleep4(80),stepSummaries.push(`hover ${act.resolved.label} (${Math.round(performance.now()-st0)}ms)`);break}case"drag":{let fromPt=Array.isArray(step.from)?{x:step.from[0],y:step.from[1],session:tab.session}:await ensureActionable(tab,step.from).then((a)=>({x:a.x,y:a.y,session:a.resolved.session})),toPt=Array.isArray(step.to)?{x:step.to[0],y:step.to[1]}:await ensureActionable(tab,step.to,{checkOcclusion:!1}).then((a)=>({x:a.x,y:a.y}));await dispatchDrag(fromPt.session,fromPt,toPt,step.steps??10),await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`drag (${fromPt.x},${fromPt.y})->(${toPt.x},${toPt.y}) (${Math.round(performance.now()-st0)}ms)`);break}case"type":{let act=await ensureActionable(tab,step.target,{requireEditable:!0});if(step.clear!==!1||!act.focusedContentEditable)await dispatchClick(act.resolved.session,act.x,act.y),await focusResolvedElement(tab,act.resolved.cssPath,act.resolved.backendNodeId,act.resolved.session,act.resolved.isolated);if(step.clear!==!1)await clearFocusedInput(act.resolved.session);if(await dispatchTypeText(act.resolved.session,step.text,{keystrokes:step.keystrokes}),step.submit)await dispatchKeyPress(act.resolved.session,"Enter");await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`type ${act.resolved.label} (${Math.round(performance.now()-st0)}ms)`);break}case"type_secret":{let secretVal=readSandboxedSecretFile(step.secret_file,lifecycle.config.secretDirs);redactor.add(secretVal),tab.secretRedactor.add(secretVal);let secretLen=secretVal.length,act=await ensureActionable(tab,step.target,{requireEditable:!0});if(await dispatchClick(act.resolved.session,act.x,act.y),await focusResolvedElement(tab,act.resolved.cssPath,act.resolved.backendNodeId,act.resolved.session,act.resolved.isolated),step.clear!==!1)await clearFocusedInput(act.resolved.session);if(await dispatchTypeText(act.resolved.session,secretVal,{keystrokes:step.keystrokes??!0}),step.submit)await dispatchKeyPress(act.resolved.session,"Enter");await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`type_secret(len=${secretLen}) ${act.resolved.label} (${Math.round(performance.now()-st0)}ms)`);break}case"press":{await dispatchKeyPress(tab.session,step.key),await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`press ${step.key} (${Math.round(performance.now()-st0)}ms)`);break}case"select":{let act=await ensureActionable(tab,step.target,{checkOcclusion:!1});if(!act.resolved.cssPath)throw Error(`select requires CSS-addressable <select> element: ${act.resolved.label}`);let chosen=await act.resolved.isolated.evaluate(`(() => {
                const sel = ${JSON.stringify(act.resolved.cssPath)};
                const wantVal = ${JSON.stringify(step.value??null)};
                const wantLabel = ${JSON.stringify(step.label??null)};
                const el = document.querySelector(sel);
                if (!el || el.tagName !== "SELECT") throw new Error("Target is not a <select> element");
                let match = null;
                for (const opt of Array.from(el.options)) {
                  if (wantVal !== null && opt.value === wantVal) { match = opt; break; }
                  if (wantLabel !== null && (opt.text || "").trim().toLowerCase().includes(wantLabel.toLowerCase())) { match = opt; break; }
                }
                if (!match) throw new Error("Option not found");
                el.value = match.value;
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
                return match.text || match.value;
              })()`);await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`select "${chosen}" (${Math.round(performance.now()-st0)}ms)`);break}case"scroll":{let dir=step.direction??"down",pages=step.pages??1,px=Math.round(pages*650),deltaY=dir==="down"?px:dir==="up"?-px:0,deltaX=dir==="right"?px:dir==="left"?-px:0,sx=400,sy=350;if(step.target){let act=await ensureActionable(tab,step.target,{checkOcclusion:!1});sx=act.x,sy=act.y}await dispatchWheel(tab.session,sx,sy,deltaX,deltaY),await waitForSmartSettle(tab,{maxSettleMs:Math.min(settleMs,800)}),stepSummaries.push(`scroll ${dir} ${pages}p (${Math.round(performance.now()-st0)}ms)`);break}case"upload":{let label=await uploadFiles(tab,step.target,step.files);await waitForSmartSettle(tab,{maxSettleMs:settleMs}),stepSummaries.push(`upload ${step.files.length} file(s) -> ${label} (${Math.round(performance.now()-st0)}ms)`);break}case"wait":{let timeout=step.timeout_ms??1e4;if(step.ms!==void 0)await sleep4(Math.min(step.ms,30000));else{let dl=Date.now()+timeout,matched=!1;while(Date.now()<dl){if(matched=await tab.isolated.evaluate(`(() => {
                      const txt = ${JSON.stringify(step.text??null)};
                      const urlSub = ${JSON.stringify(step.url_contains??null)};
                      const sel = ${JSON.stringify(step.selector??null)};
                      if (urlSub && !location.href.toLowerCase().includes(urlSub.toLowerCase())) return false;
                      if (sel && !document.querySelector(sel)) return false;
                      if (txt && !((document.body && document.body.innerText) || "").toLowerCase().includes(txt.toLowerCase())) return false;
                      return true;
                    })()`).catch(()=>!1),matched)break;await sleep4(100)}if(!matched)throw Error(`wait timed out after ${timeout}ms`)}stepSummaries.push(`wait (${Math.round(performance.now()-st0)}ms)`);break}case"wait_net":{let entry=await tab.network.waitForResponse({urlPattern:step.url_pattern,status:step.status,timeoutMs:step.timeout_ms??8000,sinceMs:batchStartMs-500});stepSummaries.push(`wait_net #${entry.index} ${entry.status} (${Math.round(performance.now()-st0)}ms)`);break}case"wait_download":{let dl=await lifecycle.downloads.waitForDownload({filenamePattern:step.filename_pattern,timeoutMs:step.timeout_ms??30000,sinceMs:batchStartMs-1000});stepSummaries.push(`wait_download ${dl.suggestedFilename} (${Math.round(performance.now()-st0)}ms)`);break}case"capture_net":{inlineOutputs.push(formatCapturedNet(tab,step,batchStartMs-60000)),stepSummaries.push(`capture_net /${step.url_pattern}/ (${Math.round(performance.now()-st0)}ms)`);break}case"extract":{if(step.selector){let val=await tab.isolated.evaluate(`(() => {
                  const sel = ${JSON.stringify(step.selector)};
                  const attr = ${JSON.stringify(step.attr??null)};
                  const all = ${JSON.stringify(Boolean(step.all))};
                  const read = (el) => attr ? el.getAttribute(attr) : (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
                  if (all) return Array.from(document.querySelectorAll(sel)).slice(0, 100).map(read);
                  const el = document.querySelector(sel);
                  return el ? read(el) : null;
                })()`);inlineOutputs.push(`EXTRACT(${step.selector}): ${JSON.stringify(val)}`)}else{let txt=await extractStructuredContent(tab,step.mode??"text",{maxChars:Math.min(maxChars,4000)});inlineOutputs.push(txt)}stepSummaries.push(`extract (${Math.round(performance.now()-st0)}ms)`);break}case"eval":{let val=await tab.isolated.evaluate(step.js);inlineOutputs.push(`EVAL: ${typeof val==="string"?val:JSON.stringify(val??null)}`),stepSummaries.push(`eval (${Math.round(performance.now()-st0)}ms)`);break}case"screenshot":{let shot=await captureScreenshot(tab,{annotate:step.annotate,fullPage:step.full_page});if(step.save_to){let safeOut=validateOutputPath(step.save_to,[lifecycle.config.downloadDir]);writeFileSync2(safeOut,Buffer.from(shot.dataBase64,"base64")),inlineOutputs.push(`SCREENSHOT saved: ${safeOut} (${(shot.bytes/1024).toFixed(1)} KB)`)}else capturedImage={dataBase64:shot.dataBase64,mimeType:shot.mimeType},inlineOutputs.push(`SCREENSHOT captured (${(shot.bytes/1024).toFixed(1)} KB, refs=${shot.annotatedRefs})`);stepSummaries.push(`screenshot (${Math.round(performance.now()-st0)}ms)`);break}}}let returnMode=input.return??"diff",completedDls=lifecycle.downloads.completedSince(batchStartMs-1000).map((d)=>({path:d.path,filename:d.suggestedFilename,sizeBytes:d.sizeBytes,sha256:d.sha256})),dialogs=tab.drainDialogs(),popups=tab.drainPopups().map((p)=>({tabId:p.tabId,url:p.url})),parts=[];if(parts.push(`OK [${input.steps.length}/${input.steps.length}] ${stepSummaries.join(" -> ")} (total ${Math.round(performance.now()-t0)}ms, tab=${tab.targetId})`),input.capture_net)parts.push(formatCapturedNet(tab,input.capture_net,batchStartMs-5000));if(inlineOutputs.length>0)parts.push(inlineOutputs.join(`
`));if(returnMode!=="none"&&returnMode!=="net"){let{snapshot,bodySnippet}=await extractPageSnapshot(tab,{scope:"auto"}),challenge=detectChallenge({url:snapshot.url,title:snapshot.title,frameUrls:tab.getAllFrameUrls(),bodySnippet});if(challenge.detected){lifecycle.setWaitingForHuman(!0);let handoff=lifecycle.mode==="headless"?await lifecycle.handoffGui(tab.targetId):null,payload={status:"needs_human",challenge:challenge.challenge,reason:challenge.reason,url:challenge.url,mode:lifecycle.mode,handoff_ms:handoff?.handoffMs??0,message:"Human verification required. Complete the challenge in the browser window, then resume."};return{text:redactAll(`${parts.join(`
`)}
${JSON.stringify(payload,null,2)}`),image:capturedImage}}let remainingBudget=Math.max(800,maxChars-parts.reduce((a,p)=>a+p.length+1,0));if(returnMode==="digest")parts.push(renderDigest(snapshot,remainingBudget));else parts.push(renderDiff(prevSnapshot,snapshot,{dialogs,popups,downloads:completedDls},remainingBudget))}else{if(dialogs.length>0)parts.push(dialogs.map((d)=>`DIALOG ${d}`).join(`
`));if(popups.length>0)parts.push(popups.map((p)=>`POPUP OPENED: tab_id=${p.tabId} url=${p.url}`).join(`
`));for(let dl of completedDls)parts.push(`DOWNLOAD COMPLETED: ${dl.path??dl.filename} (${dl.sizeBytes??0} B${dl.sha256?`, sha256:${dl.sha256}`:""})`)}return{text:redactAll(parts.join(`
`)),image:capturedImage}}catch(err){let msg=err instanceof Error?err.message:String(err),totalSteps=input.steps.length,completedCount=stepSummaries.length,failedStepNum=completedCount+1,remainingCount=Math.max(0,totalSteps-failedStepNum),dialogs=tab.drainDialogs(),popups=tab.drainPopups().map((p)=>({tabId:p.tabId,url:p.url})),completedDls=lifecycle.downloads.completedSince(batchStartMs-1000).map((d)=>({path:d.path,filename:d.suggestedFilename,sizeBytes:d.sizeBytes,sha256:d.sha256})),errParts=[];if(completedCount>0)errParts.push(`PARTIAL [${completedCount}/${totalSteps} succeeded; failed at step ${failedStepNum}/${totalSteps}: ${currentStepDesc}]`),errParts.push(`Completed steps (do NOT re-run):
${stepSummaries.map((s,idx)=>`  ${idx+1}. ${s}`).join(`
`)}`);else if(totalSteps>1)errParts.push(`FAILED [0/${totalSteps} succeeded; failed at step 1/${totalSteps}: ${currentStepDesc}]`);if(inlineOutputs.length>0)errParts.push(inlineOutputs.join(`
`));if(dialogs.length>0)errParts.push(dialogs.map((d)=>`DIALOG ${d}`).join(`
`));if(popups.length>0)errParts.push(popups.map((p)=>`POPUP OPENED: tab_id=${p.tabId} url=${p.url}`).join(`
`));for(let dl of completedDls)errParts.push(`DOWNLOAD COMPLETED: ${dl.path??dl.filename} (${dl.sizeBytes??0} B${dl.sha256?`, sha256:${dl.sha256}`:""})`);if(errParts.push(totalSteps>1?`ERROR [step ${failedStepNum}/${totalSteps}]: ${msg}`:`ERROR: ${msg}`),remainingCount>0){let nextNum=failedStepNum+1,skippedRange=nextNum===totalSteps?`${nextNum}`:`${nextNum}..${totalSteps}`;errParts.push(`Skipped steps: ${skippedRange} (${remainingCount} remaining). Resume from step ${failedStepNum}.`)}return{text:redactAll(errParts.join(`
`)),image:capturedImage,isError:!0}}finally{redactor.clear()}})}async function executeInspect(lifecycle,input,mcpSessionId){let tab=await lifecycle.resolveTab({tabId:input.tab_id,mcpSessionId});return tab.enqueue(async()=>{let view=input.view??"digest",maxChars=input.max_chars??6000;if(view==="screenshot"){let shot=await captureScreenshot(tab,{annotate:input.annotate,fullPage:input.full_page});if(input.save_to){let safeOut=validateOutputPath(input.save_to,[lifecycle.config.downloadDir]);return writeFileSync2(safeOut,Buffer.from(shot.dataBase64,"base64")),{text:`Screenshot saved to ${safeOut} (${(shot.bytes/1024).toFixed(1)} KB, annotated_refs=${shot.annotatedRefs})`}}return{text:`Screenshot (${(shot.bytes/1024).toFixed(1)} KB, annotated_refs=${shot.annotatedRefs}) | ${tab.url}`,image:{dataBase64:shot.dataBase64,mimeType:shot.mimeType}}}if(view==="digest"){let{snapshot,bodySnippet}=await extractPageSnapshot(tab,{scope:input.scope??"auto"}),challenge=detectChallenge({url:snapshot.url,title:snapshot.title,frameUrls:tab.getAllFrameUrls(),bodySnippet}),digest=renderDigest(snapshot,maxChars),header=`[${snapshot.extractionMs}ms | ${snapshot.elements.length} refs | ${snapshot.frameCount} frame(s) | ${snapshot.source}]`,out=tab.secretRedactor.redact(challenge.detected?`${header}
NEEDS_HUMAN (${challenge.challenge}): ${challenge.reason}
${digest}`:`${header}
${digest}`);if(input.save_to){let safeOut=validateOutputPath(input.save_to,[lifecycle.config.downloadDir]);writeFileSync2(safeOut,out,"utf8")}return{text:out}}let content=tab.secretRedactor.redact(await extractStructuredContent(tab,view,{scope:input.scope,query:input.query,maxChars}));if(input.save_to){let safeOut=validateOutputPath(input.save_to,[lifecycle.config.downloadDir]);writeFileSync2(safeOut,content,"utf8")}return{text:content}})}async function executeNet(lifecycle,input,mcpSessionId){let tab=await lifecycle.resolveTab({tabId:input.tab_id,mcpSessionId});return tab.enqueue(async()=>{let maxChars=input.max_chars??6000;if(input.action==="clear")return tab.network.clear(),{text:"Cleared captured XHR/fetch buffer for current tab."};if(input.action==="block_assets"){let mode=input.block_assets??"none";return await tab.network.setBlockAssets(mode),{text:`Asset blocking set to "${mode}" via C++ Network.setBlockedURLs.`}}if(input.action==="list"){let entries=tab.network.list(input.url_pattern);if(entries.length===0)return{text:`No captured JSON XHR/fetch requests${input.url_pattern?` matching /${input.url_pattern}/`:""} (block_assets=${tab.network.currentBlockMode}).`};return{text:entries.map((e)=>`#${e.index} ${e.status} ${e.method} ${(e.bodySize/1024).toFixed(1)}KB ${e.durationMs}ms ${e.url}`).join(`
`).slice(0,maxChars)}}let entry=input.index!==void 0?tab.network.getByIndex(input.index):input.url_pattern?tab.network.latestMatching(input.url_pattern):tab.network.list().at(-1);if(!entry)return{text:"No matching captured XHR/fetch entry found.",isError:!0};let formatted;if(entry.json!==void 0){let projected=input.pick?projectJson(entry.json,input.pick,input.max_items??25):entry.bodySize>maxChars?summarizeJsonShape(entry.json):entry.json;formatted=JSON.stringify(projected,null,2)}else formatted=entry.bodyText??"(empty body)";if(input.save_to){let safeOut=validateOutputPath(input.save_to,[lifecycle.config.downloadDir]);return writeFileSync2(safeOut,tab.secretRedactor.redact(entry.bodyText??formatted),"utf8"),{text:`Saved #${entry.index} (${entry.bodySize} B) to ${safeOut}`}}let header=`#${entry.index} ${entry.status} ${entry.method} ${entry.url} (${entry.durationMs}ms, ${(entry.bodySize/1024).toFixed(1)}KB)`,body=formatted.length>maxChars?`${formatted.slice(0,maxChars-30)}
... (truncated at ${maxChars} chars)`:formatted;return{text:tab.secretRedactor.redact(`${header}
${body}`)}})}async function executeTabs(lifecycle,input,_mcpSessionId){if(input.action==="list"){if(!lifecycle.isRunning)return{text:"Browser is asleep (0 open tabs)."};let tabs=await lifecycle.listPageTargets();if(tabs.length===0)return{text:"No open tabs."};return{text:tabs.map((t,i)=>`${t.active?"*":" "} [${i+1}] ${t.targetId} | ${t.title||"(untitled)"} | ${t.url}`).join(`
`)}}if(input.action==="open"){let safeUrl=input.url?assertSafeNavigationUrl(input.url):"about:blank",tab=await lifecycle.createTab(safeUrl);if(safeUrl!=="about:blank")await waitForPageLoad(tab,"load",15000).catch(()=>{});return{text:`Opened tab ${tab.targetId} -> ${tab.url}`}}if(input.action==="focus"){if(!input.tab_id)return{text:"Error: tab_id is required for focus.",isError:!0};let tab=await lifecycle.focusTab(input.tab_id);return{text:`Focused tab ${tab.targetId} | ${tab.url}`}}if(input.action==="close"){if(!input.tab_id)return{text:"Error: tab_id is required for close.",isError:!0};return{text:await lifecycle.closeTab(input.tab_id)?`Closed tab ${input.tab_id}`:`Tab ${input.tab_id} not found`}}if(input.action==="fanout"){let rawUrls=input.urls??[];if(rawUrls.length===0)return{text:"Error: fanout requires a non-empty urls array.",isError:!0};let urls=rawUrls.map((u)=>assertSafeNavigationUrl(u));await lifecycle.ensureBrowser();let t0=performance.now(),concurrency=Math.max(1,Math.min(input.concurrency??3,5,urls.length)),maxPerUrl=input.max_chars_per_url??1500,extractMode=input.extract??"text",results=Array(urls.length),cursor=0;async function worker(){let tab=await lifecycle.createTab("about:blank",{enforceCap:!1});try{if(input.block_assets&&input.block_assets!=="none")await tab.network.setBlockAssets(input.block_assets);while(cursor<urls.length){let idx=cursor++,targetUrl=urls[idx],ut0=performance.now();try{tab.network.clear();let navStart=Date.now(),loadP=waitForPageLoad(tab,"load",15000);await tab.session.send("Page.navigate",{url:targetUrl}),tab.url=targetUrl,await loadP,await waitForSmartSettle(tab,{maxSettleMs:1000});let content;if(input.capture_net)content=formatCapturedNet(tab,input.capture_net,navStart-500);else if(extractMode==="digest"){let{snapshot}=await extractPageSnapshot(tab,{scope:"auto"});content=renderDigest(snapshot,maxPerUrl)}else content=await extractStructuredContent(tab,extractMode,{maxChars:maxPerUrl});results[idx]={url:targetUrl,ok:!0,ms:Math.round(performance.now()-ut0),content}}catch(err){results[idx]={url:targetUrl,ok:!1,ms:Math.round(performance.now()-ut0),content:`ERROR: ${err instanceof Error?err.message:String(err)}`}}}}finally{await lifecycle.closeTab(tab.targetId).catch(()=>{})}}await Promise.all(Array.from({length:concurrency},()=>worker()));let outLines=[`FANOUT [${urls.length} URLs, concurrency=${concurrency}, total=${Math.round(performance.now()-t0)}ms]:`];for(let i=0;i<results.length;i++){let r=results[i];outLines.push(`
--- [${i+1}] ${r.url} (${r.ok?"OK":"ERR"} ${r.ms}ms) ---
${r.content}`)}return{text:outLines.join(`
`)}}return{text:`Unknown tabs action: ${String(input.action)}`,isError:!0}}async function executeSession(lifecycle,input,mcpSessionId){if(input.idle_timeout_sec!==void 0)lifecycle.setIdleTimeout(input.idle_timeout_sec);switch(input.action){case"wake":{let t0=performance.now();await lifecycle.ensureBrowser(input.mode);let status=await lifecycle.getStatus();return{text:JSON.stringify({woke:!0,elapsed_ms:Math.round(performance.now()-t0),mode:status.mode,transport:status.transport,browser:status.browser,externalOwner:status.externalOwner},null,2)}}case"sleep":{let res=await lifecycle.sleep();return{text:JSON.stringify({slept:res.closed,externalOwner:res.externalOwner,elapsed_ms:res.elapsedMs,note:res.externalOwner?"Disconnected from externally owned browser without closing it.":"Browser closed cleanly via CDP Browser.close."},null,2)}}case"handoff_gui":{let res=await lifecycle.handoffGui(input.tab_id);return{text:JSON.stringify({status:"needs_human",mode:res.mode,handoff_ms:res.handoffMs,url:res.url,rdp_ready:res.rdpReady},null,2)}}case"handoff_remote":{let rawWait=input.wait_sec===void 0?90:input.wait_sec,waitSec=typeof rawWait==="number"&&Number.isFinite(rawWait)?Math.max(0,Math.min(180,rawWait)):90,summary=await lifecycle.handoff.start({tabId:input.tab_id,mcpSessionId,mode:input.mode,reason:input.reason,timeoutSec:input.timeout_sec}),waited=await lifecycle.handoff.waitForCompletion(summary.id,waitSec*1000);if(!waited.completed)return{text:JSON.stringify({status:"waiting",handoff_id:waited.summary.id,tab_id:waited.summary.tab_id,url:waited.summary.url,expires_at:waited.summary.expires_at,note:"User has not completed handoff yet; session remains active and will wake/notify on completion."},null,2)};let digestText="",finalUrl=waited.summary.url,finalTitle=waited.summary.title,tab=lifecycle.getTab(waited.summary.tab_id);if(tab&&!tab.isDisposed&&lifecycle.isRunning)try{let{snapshot}=await tab.enqueue(()=>extractPageSnapshot(tab,{scope:"auto"}));finalUrl=snapshot.url||finalUrl,finalTitle=snapshot.title||finalTitle,digestText=renderDigest(snapshot,4000)}catch{}let payload={status:waited.summary.status,handoff_id:waited.summary.id,tab_id:waited.summary.tab_id,url:finalUrl,title:finalTitle,domain:extractDomain(finalUrl)||waited.summary.domain};if(waited.note)payload.note=waited.note;let text=digestText?`${JSON.stringify(payload,null,2)}

${digestText}`:JSON.stringify(payload,null,2);return{text:tab?tab.secretRedactor.redact(text):text}}case"cookies":{let summary=await lifecycle.getCookiesSummary(input.domain);return{text:JSON.stringify({redacted:!0,total:summary.total,domains:summary.domains},null,2)}}case"status":case"diagnostics":{let status=await lifecycle.getStatus();return{text:JSON.stringify(status,null,2)}}}}var init_actions=__esm(()=>{init_stealth();init_input();init_actionability();init_extractor();init_handoff();init_network();init_upload();init_secret()});import{execFileSync}from"node:child_process";import{createDecipheriv,createHash as createHash2,pbkdf2Sync}from"node:crypto";import{copyFileSync,existsSync as existsSync6,mkdtempSync,rmSync}from"node:fs";import{platform as platform7,tmpdir as tmpdir3}from"node:os";import{join as join5}from"node:path";function getLinuxV11Password(){if(cachedV11Password!==void 0)return cachedV11Password;if(platform7()!=="linux")return cachedV11Password=null,null;let lookups=[["secret-tool",["lookup","xdg:schema","chrome_libsecret_os_crypt_password_v2","application","chrome"]],["secret-tool",["lookup","application","helium"]],["secret-tool",["lookup","application","chromium"]],["secret-tool",["lookup","application","chrome"]]];for(let[cmd,args]of lookups)try{let out=execFileSync(cmd,args,{encoding:"utf8",timeout:1500,stdio:["ignore","pipe","ignore"]}).trim();if(out.length>0)return cachedV11Password=out,out}catch{}return cachedV11Password=null,null}function decryptChromiumCookieValue(encrypted,hostKey,schemaVersion,v11Password){if(encrypted.length<4)return null;let prefix=Buffer.from(encrypted.subarray(0,3)).toString("ascii");if(prefix!=="v10"&&prefix!=="v11")return Buffer.from(encrypted).toString("utf8");let secret=prefix==="v10"?"peanuts":v11Password??getLinuxV11Password();if(!secret)return null;try{let key=pbkdf2Sync(secret,"saltysalt",1,16,"sha1"),iv=Buffer.alloc(16,32),decipher=createDecipheriv("aes-128-cbc",key,iv),decrypted=Buffer.concat([decipher.update(encrypted.subarray(3)),decipher.final()]);if(schemaVersion>=24&&decrypted.length>=32){let expectedHash=createHash2("sha256").update(hostKey).digest();if(decrypted.subarray(0,32).equals(expectedHash))return decrypted.subarray(32).toString("utf8")}return decrypted.toString("utf8")}catch{return null}}function cookieMatchesUrl(cookieDomain,cookiePath,url){let host=url.hostname.toLowerCase(),dom=cookieDomain.toLowerCase(),domClean=dom.startsWith(".")?dom.slice(1):dom;if(!(host===domClean||dom.startsWith(".")&&host.endsWith(`.${domClean}`)))return!1;if(!cookiePath||cookiePath==="/")return!0;return url.pathname.startsWith(cookiePath)}async function getCookiesForUrl(targetUrl,opts={}){let url=new URL(targetUrl);if(opts.lifecycle?.isRunning&&opts.lifecycle.cdpClient)try{let res=await opts.lifecycle.cdpClient.send("Storage.getCookies"),nowSec=Date.now()/1000;return(res.cookies??[]).filter((c)=>{if(c.expires&&c.expires>0&&c.expires<nowSec)return!1;if(c.secure&&url.protocol!=="https:")return!1;return cookieMatchesUrl(c.domain,c.path,url)}).map((c)=>({name:c.name,value:c.value,domain:c.domain,path:c.path,secure:Boolean(c.secure),httpOnly:Boolean(c.httpOnly)}))}catch{}let dir=opts.userDataDir??opts.lifecycle?.config.userDataDir;if(!dir)return[];let dbSrc=join5(dir,"Default","Cookies");if(!existsSync6(dbSrc))return[];let tmp=mkdtempSync(join5(tmpdir3(),"hp-cookies-")),dbCopy=join5(tmp,"Cookies");try{copyFileSync(dbSrc,dbCopy);let sqliteMod=await import("bun:sqlite").catch(()=>null);if(!sqliteMod)return[];let db=new sqliteMod.Database(dbCopy,{readonly:!0});try{let metaRow=db.query("SELECT value FROM meta WHERE key = 'version'").get(),schemaVersion=Number(metaRow?.value??20),rows=db.query("SELECT host_key, name, value, encrypted_value, path, is_secure, is_httponly, expires_utc FROM cookies").all(),nowChromeUs=(Date.now()+11644473600000)*1000,out=[];for(let r of rows){let hostKey=String(r.host_key??""),path=String(r.path??"/"),isSecure=Boolean(r.is_secure),expiresUtc=Number(r.expires_utc??0);if(expiresUtc>0&&expiresUtc<nowChromeUs)continue;if(isSecure&&url.protocol!=="https:")continue;if(!cookieMatchesUrl(hostKey,path,url))continue;let val=String(r.value??"");if(!val&&r.encrypted_value instanceof Uint8Array&&r.encrypted_value.length>0){let dec=decryptChromiumCookieValue(r.encrypted_value,hostKey,schemaVersion);if(dec===null)continue;val=dec}if(!val)continue;out.push({name:String(r.name??""),value:val,domain:hostKey,path,secure:isSecure,httpOnly:Boolean(r.is_httponly)})}return out}finally{db.close()}}catch{return[]}finally{rmSync(tmp,{recursive:!0,force:!0})}}var cachedV11Password;var init_cookies=()=>{};function htmlToCompactText(html){return html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<noscript[\s\S]*?<\/noscript>/gi," ").replace(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi,`
# $2
`).replace(/<(li)[^>]*>([\s\S]*?)<\/\1>/gi,`
- $2`).replace(/<(p|div|br|tr)[^>]*>/gi,`
`).replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/[ \t]+/g," ").replace(/\n{3,}/g,`

`).trim()}function deriveSiteCsrfHeaders(url,cookies){let extra={},host=url.hostname.toLowerCase();if(host.endsWith("linkedin.com")){let jsid=cookies.find((c)=>c.name==="JSESSIONID")?.value;if(jsid)extra["csrf-token"]=jsid.replace(/^"|"$/g,""),extra["x-restli-protocol-version"]="2.0.0"}if(host.endsWith("x.com")||host.endsWith("twitter.com")){let ct0=cookies.find((c)=>c.name==="ct0")?.value;if(ct0)extra["x-csrf-token"]=ct0}return extra}async function executeFetch(lifecycle,input,mcpSessionId){let t0=performance.now(),maxChars=input.max_chars??6000,method=input.method??"GET",parsedUrl;try{if(parsedUrl=new URL(input.url),parsedUrl.protocol!=="http:"&&parsedUrl.protocol!=="https:")return{text:`Error: Unsupported protocol ${parsedUrl.protocol}`,isError:!0}}catch{return{text:`Error: Invalid URL "${input.url}"`,isError:!0}}let headers={"user-agent":"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",accept:"application/json, text/html,application/xhtml+xml;q=0.9,*/*;q=0.8","accept-language":"en-US,en;q=0.9"},cookieCount=0;if(input.use_cookies!==!1){let cookies=await getCookiesForUrl(input.url,{lifecycle});if(cookieCount=cookies.length,cookies.length>0)headers.cookie=cookies.map((c)=>`${c.name}=${c.value}`).join("; "),Object.assign(headers,deriveSiteCsrfHeaders(parsedUrl,cookies))}if(input.headers)for(let[k,v]of Object.entries(input.headers))headers[k.toLowerCase()]=v;let bodyPayload;if(input.body!==void 0){if(typeof input.body==="string")bodyPayload=input.body;else if(bodyPayload=JSON.stringify(input.body),!headers["content-type"])headers["content-type"]="application/json"}try{let resp=await fetch(input.url,{method,headers,body:method==="GET"?void 0:bodyPayload,redirect:"follow"}),contentType=resp.headers.get("content-type")??"",cfMitigated=resp.headers.get("cf-mitigated")??"",rawText=await resp.text(),title=rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim()??"",challenge=detectChallenge({url:resp.url||input.url,title,bodySnippet:rawText.slice(0,1500)});if(cfMitigated.includes("challenge")||challenge.detected||resp.status===403||resp.status===429){if(input.escalate&&method==="GET"){let actRes=await executeAct(lifecycle,{steps:[{op:"goto",url:input.url}],return:"none"},mcpSessionId);if(actRes.isError)return actRes;return executeInspect(lifecycle,{view:input.format==="markdown"?"markdown":"text",max_chars:maxChars},mcpSessionId)}return{text:JSON.stringify({status:"needs_browser_escalation",http_status:resp.status,challenge:challenge.detected?challenge.challenge:void 0,elapsed_ms:Math.round(performance.now()-t0),cookies_sent:cookieCount,hint:"Use browser_act goto or pass escalate:true to load in full Chromium."},null,2)}}let fmt=input.format??"auto",isJson=fmt==="json"||contentType.toLowerCase().includes("json")||fmt==="auto"&&(rawText.trimStart().startsWith("{")||rawText.trimStart().startsWith("[")),bodyOut;if(isJson)try{let parsed=JSON.parse(rawText),projected=input.pick?projectJson(parsed,input.pick,input.max_items??25):parsed;bodyOut=JSON.stringify(projected,null,2)}catch{bodyOut=rawText}else if(fmt==="raw")bodyOut=rawText;else bodyOut=htmlToCompactText(rawText);if(bodyOut.length>maxChars)bodyOut=`${bodyOut.slice(0,maxChars-30)}
... (truncated at ${maxChars} chars)`;return{text:`${`TIER-0 ${resp.status} ${method} ${resp.url||input.url} (${Math.round(performance.now()-t0)}ms, cookies=${cookieCount}, 0MB browser)`}
${bodyOut}`}}catch(err){return{text:`ERROR: Tier-0 fetch failed: ${err instanceof Error?err.message:String(err)}`,isError:!0}}}var init_fetch=__esm(()=>{init_stealth();init_actions();init_network();init_cookies()});import{existsSync as existsSync7}from"node:fs";import{platform as platform8}from"node:os";import{accessSync,constants,existsSync}from"node:fs";import{platform}from"node:os";import{basename,join}from"node:path";var LINUX_CANDIDATES=[{kind:"helium",name:"Helium",paths:["/opt/helium/helium","/usr/local/bin/helium","/usr/bin/helium","/usr/bin/helium-browser"],bins:["helium","helium-browser"]},{kind:"chrome",name:"Google Chrome",paths:["/usr/bin/google-chrome-stable","/usr/bin/google-chrome","/opt/google/chrome/chrome","/usr/bin/google-chrome-beta"],bins:["google-chrome-stable","google-chrome"]},{kind:"chromium",name:"Chromium",paths:["/usr/bin/chromium","/usr/bin/chromium-browser","/snap/bin/chromium","/usr/lib/chromium/chromium"],bins:["chromium","chromium-browser"]},{kind:"brave",name:"Brave",paths:["/usr/bin/brave-browser-stable","/usr/bin/brave-browser","/opt/brave.com/brave/brave"],bins:["brave-browser","brave"]},{kind:"edge",name:"Microsoft Edge",paths:["/usr/bin/microsoft-edge-stable","/usr/bin/microsoft-edge","/opt/microsoft/msedge/msedge"],bins:["microsoft-edge-stable","microsoft-edge"]}],MACOS_CANDIDATES=[{kind:"helium",name:"Helium",paths:["/Applications/Helium.app/Contents/MacOS/Helium"],bins:["helium"]},{kind:"chrome",name:"Google Chrome",paths:["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta"],bins:["google-chrome"]},{kind:"chromium",name:"Chromium",paths:["/Applications/Chromium.app/Contents/MacOS/Chromium"],bins:["chromium"]},{kind:"brave",name:"Brave",paths:["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"],bins:["brave-browser"]},{kind:"edge",name:"Microsoft Edge",paths:["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],bins:["microsoft-edge"]}];function isExecutable(filePath){try{if(!existsSync(filePath))return!1;return accessSync(filePath,constants.X_OK),!0}catch{return!1}}function findInPath(binName,envPath=process.env.PATH??""){let dirs=envPath.split(platform()==="win32"?";":":").filter(Boolean);for(let dir of dirs){let full=join(dir,binName);if(isExecutable(full))return full}return null}function inferBrowserKind(executablePath){let lower=executablePath.toLowerCase(),base=basename(lower);if(lower.includes("helium"))return"helium";if(base.includes("brave")||lower.includes("/brave"))return"brave";if(base.includes("msedge")||base.includes("edge")||lower.includes("microsoft edge"))return"edge";if(base.includes("chromium"))return"chromium";if(base.includes("chrome"))return"chrome";return"unknown"}function detectAllBrowsers(osPlatform=platform()){let candidates=osPlatform==="darwin"?MACOS_CANDIDATES:LINUX_CANDIDATES,found=[],seenPaths=new Set;for(let cand of candidates){for(let p of cand.paths)if(!seenPaths.has(p)&&isExecutable(p)){seenPaths.add(p),found.push({path:p,kind:cand.kind,name:cand.name});break}if(found.some((f)=>f.kind===cand.kind))continue;for(let bin of cand.bins){let p=findInPath(bin);if(p&&!seenPaths.has(p)){seenPaths.add(p),found.push({path:p,kind:cand.kind,name:cand.name});break}}}return found}function detectBrowser(browserSetting="auto",osPlatform=platform()){if(browserSetting&&browserSetting!=="auto"){let direct=isExecutable(browserSetting)?browserSetting:findInPath(browserSetting);if(!direct)throw Error(`Configured browser executable not found or not executable: "${browserSetting}"`);let kind=inferBrowserKind(direct),labelMap={helium:"Helium",chrome:"Google Chrome",chromium:"Chromium",brave:"Brave",edge:"Microsoft Edge",unknown:basename(direct)};return{path:direct,kind,name:labelMap[kind]}}let best=detectAllBrowsers(osPlatform)[0];if(!best)throw Error("No Chromium-based browser found (searched Helium, Google Chrome, Chromium, Brave, Edge). Install Helium/Chrome or pass --browser /path/to/browser.");return best}function buildLaunchArgs(opts){let{browser,config,mode,transport}=opts,osPlat=opts.osPlatform??platform(),wayland=opts.waylandDisplay!==void 0?opts.waylandDisplay:process.env.WAYLAND_DISPLAY,args=[`--user-data-dir=${config.userDataDir}`,"--no-first-run","--no-default-browser-check","--no-pings","--disable-blink-features=AutomationControlled","--process-per-site","--disable-background-timer-throttling","--disable-backgrounding-occluded-windows","--disable-renderer-backgrounding"];if(transport==="pipe")args.push("--remote-debugging-pipe");else{let port=opts.wsPort??config.wsPort;args.push(`--remote-debugging-port=${port}`),args.push("--remote-debugging-address=127.0.0.1")}if(mode==="headless")args.push("--headless=new");else if(osPlat==="linux"&&wayland)args.push("--ozone-platform=wayland");if(osPlat==="linux"&&process.env.RAWCDP_PASSWORD_STORE)args.push(`--password-store=${process.env.RAWCDP_PASSWORD_STORE}`);let disableFeatures=[],enableFeatures=[];if(browser.kind==="helium"){if(disableFeatures.push("InfiniteTabsFreezing"),config.disableHeliumNoise)disableFeatures.push("HeliumNoise");if(config.splitClientHello)enableFeatures.push("HeliumSplitClientHello")}if(config.enableWebMCP)enableFeatures.push("WebMCP");if(disableFeatures.length>0)args.push(`--disable-features=${disableFeatures.join(",")}`);if(enableFeatures.length>0)args.push(`--enable-features=${enableFeatures.join(",")}`);return args.push("about:blank"),args}import{spawn}from"node:child_process";import{lstatSync as lstatSync2,mkdirSync as mkdirSync3,readFileSync as readFileSync4,readlinkSync,unlinkSync}from"node:fs";import{createServer}from"node:net";import{hostname,platform as platform5}from"node:os";import{join as join3}from"node:path";class StealthViolationError extends Error{constructor(method){super(`HARD STEALTH INVARIANT VIOLATION: CDP method "${method}" is strictly forbidden in rawcdp. Use Page.createIsolatedWorld + Runtime.evaluate(contextId) instead.`);this.name="StealthViolationError"}}class CdpProtocolError extends Error{method;code;data;constructor(method,code,message,data){super(`CDP ${method} failed (${code}): ${message}`);this.method=method;this.code=code;this.data=data;this.name="CdpProtocolError"}}var FORBIDDEN_METHODS=new Set(["runtime.enable"]);function assertStealthMethodAllowed(method){let normalized=method.trim().toLowerCase();if(FORBIDDEN_METHODS.has(normalized))throw new StealthViolationError(method)}class CdpClient{transport;nextId=0;pending=new Map;globalListeners=new Map;sessionListeners=new Map;closeListeners=new Set;commandCount=0;runtimeEnableAttempts=0;constructor(transport){this.transport=transport;transport.onMessage((raw)=>this.handleMessage(raw)),transport.onClose((reason)=>this.handleClose(reason))}get isOpen(){return this.transport.isOpen}get stats(){return{transport:this.transport.kind,commandCount:this.commandCount,pendingCount:this.pending.size,runtimeEnableAttempts:this.runtimeEnableAttempts}}send(method,params={},sessionId,timeoutMs=15000){if(method.trim().toLowerCase()==="runtime.enable")this.runtimeEnableAttempts++,assertStealthMethodAllowed(method);if(!this.transport.isOpen)return Promise.reject(Error(`CDP transport closed before sending ${method}`));let id=++this.nextId;this.commandCount++;let payload={id,method};if(params&&Object.keys(params).length>0)payload.params=params;if(sessionId)payload.sessionId=sessionId;return new Promise((resolve,reject)=>{let timer=setTimeout(()=>{this.pending.delete(id),reject(Error(`CDP timeout after ${timeoutMs}ms: ${method}${sessionId?` [${sessionId}]`:""}`))},timeoutMs);this.pending.set(id,{method,sessionId,resolve,reject,timer});try{this.transport.send(JSON.stringify(payload))}catch(err){clearTimeout(timer),this.pending.delete(id),reject(err instanceof Error?err:Error(String(err)))}})}session(sessionId){return new CdpSession(this,sessionId)}on(method,handler){let set=this.globalListeners.get(method);if(!set)set=new Set,this.globalListeners.set(method,set);return set.add(handler),()=>{if(set?.delete(handler),set&&set.size===0)this.globalListeners.delete(method)}}onSession(sessionId,method,handler){let byMethod=this.sessionListeners.get(sessionId);if(!byMethod)byMethod=new Map,this.sessionListeners.set(sessionId,byMethod);let set=byMethod.get(method);if(!set)set=new Set,byMethod.set(method,set);return set.add(handler),()=>{if(set?.delete(handler),set&&set.size===0)byMethod?.delete(method);if(byMethod&&byMethod.size===0)this.sessionListeners.delete(sessionId)}}clearSessionListeners(sessionId){this.sessionListeners.delete(sessionId)}onClose(handler){return this.closeListeners.add(handler),()=>this.closeListeners.delete(handler)}close(){this.transport.close()}handleMessage(raw){let msg;try{msg=JSON.parse(raw)}catch{return}if(typeof msg.id==="number"){let req=this.pending.get(msg.id);if(!req)return;if(this.pending.delete(msg.id),clearTimeout(req.timer),msg.error)req.reject(new CdpProtocolError(req.method,msg.error.code??-32000,msg.error.message??"Unknown CDP error",msg.error.data));else req.resolve(msg.result??{});return}if(typeof msg.method==="string"){let params=msg.params??{},sid=msg.sessionId;if(sid){let handlers=this.sessionListeners.get(sid)?.get(msg.method);if(handlers)for(let fn of[...handlers])try{fn(params,sid)}catch{}}let globals=this.globalListeners.get(msg.method);if(globals)for(let fn of[...globals])try{fn(params,sid)}catch{}}}handleClose(reason){let err=Error(`CDP connection closed${reason?`: ${reason}`:""}`);for(let[id,req]of this.pending)clearTimeout(req.timer),req.reject(err),this.pending.delete(id);this.sessionListeners.clear();for(let fn of[...this.closeListeners])try{fn(reason)}catch{}}}class CdpSession{client;sessionId;constructor(client,sessionId){this.client=client;this.sessionId=sessionId}send(method,params={},timeoutMs=15000){return this.client.send(method,params,this.sessionId,timeoutMs)}on(method,handler){return this.client.onSession(this.sessionId,method,handler)}}class PipeTransport{writer;reader;kind="pipe";open=!0;messageCb;closeCb;pendingChunks=[];closedNotified=!1;constructor(writer,reader){this.writer=writer;this.reader=reader;this.reader.on("data",(chunk)=>{let buf=typeof chunk==="string"?Buffer.from(chunk,"utf8"):chunk;this.handleChunk(buf)}),this.reader.on("end",()=>this.notifyClose("pipe reader ended")),this.reader.on("close",()=>this.notifyClose("pipe reader closed")),this.reader.on("error",(err)=>this.notifyClose(`pipe reader error: ${err.message}`)),this.writer.on("error",(err)=>this.notifyClose(`pipe writer error: ${err.message}`)),this.writer.on("close",()=>this.notifyClose("pipe writer closed"))}get isOpen(){return this.open}onMessage(cb){this.messageCb=cb}onClose(cb){this.closeCb=cb}send(rawJson){if(!this.open)throw Error("CDP PipeTransport is closed");this.writer.write(`${rawJson}\x00`)}close(){if(!this.open)return;this.open=!1;try{this.writer.end()}catch{}try{this.reader.destroy()}catch{}this.notifyClose("closed by caller")}handleChunk(chunk){let offset=0,len=chunk.length;while(offset<len){let zeroIdx=chunk.indexOf(0,offset);if(zeroIdx===-1){this.pendingChunks.push(offset===0?chunk:chunk.subarray(offset));return}let frame;if(this.pendingChunks.length===0)frame=chunk.toString("utf8",offset,zeroIdx);else{if(zeroIdx>offset)this.pendingChunks.push(chunk.subarray(offset,zeroIdx));frame=Buffer.concat(this.pendingChunks).toString("utf8"),this.pendingChunks=[]}if(offset=zeroIdx+1,frame.length>0&&this.messageCb)this.messageCb(frame)}}notifyClose(reason){if(this.open=!1,this.closedNotified)return;this.closedNotified=!0,this.pendingChunks=[],this.closeCb?.(reason)}}class WsTransport{ws;kind="ws";open=!1;messageCb;closeCb;closedNotified=!1;constructor(ws){this.ws=ws;this.open=ws.readyState===WebSocket.OPEN,ws.addEventListener("message",(ev)=>{let data=typeof ev.data==="string"?ev.data:String(ev.data);if(data.length>0&&this.messageCb)this.messageCb(data)}),ws.addEventListener("close",(ev)=>{this.notifyClose(`ws closed (code=${ev.code}${ev.reason?` ${ev.reason}`:""})`)}),ws.addEventListener("error",()=>{this.notifyClose("ws error")})}static connect(wsUrl,timeoutMs=8000){return new Promise((resolve,reject)=>{let ws=new WebSocket(wsUrl),settled=!1,timer=setTimeout(()=>{if(settled)return;settled=!0;try{ws.close()}catch{}reject(Error(`Timed out connecting to CDP WebSocket after ${timeoutMs}ms: ${wsUrl}`))},timeoutMs);ws.addEventListener("open",()=>{if(settled)return;settled=!0,clearTimeout(timer),resolve(new WsTransport(ws))},{once:!0}),ws.addEventListener("error",()=>{if(settled)return;settled=!0,clearTimeout(timer),reject(Error(`Failed to connect to CDP WebSocket: ${wsUrl}`))},{once:!0})})}get isOpen(){return this.open&&this.ws.readyState===WebSocket.OPEN}onMessage(cb){this.messageCb=cb}onClose(cb){this.closeCb=cb}send(rawJson){if(!this.isOpen)throw Error("CDP WsTransport is closed");this.ws.send(rawJson)}close(){if(!this.open)return;this.open=!1;try{this.ws.close()}catch{}this.notifyClose("closed by caller")}notifyClose(reason){if(this.open=!1,this.closedNotified)return;this.closedNotified=!0,this.closeCb?.(reason)}}init_secret();import{createHash}from"node:crypto";import{existsSync as existsSync2,mkdirSync as mkdirSync2,readFileSync as readFileSync2,renameSync,statSync}from"node:fs";import{basename as basename2,extname,join as join2,resolve as resolve2}from"node:path";function sanitizeFilename(raw){let safe=basename2(raw.replace(/\\/g,"/")).replace(/[\x00-\x1f\x7f]/g,"").trim().replace(/^\.+/,"").replace(/[/\\:*?"<>|]/g,"_");return safe.length>0?safe.slice(0,200):"download.bin"}function deduplicatePath(dir,filename){let safeName=sanitizeFilename(filename),ext=extname(safeName),stem=ext?safeName.slice(0,-ext.length):safeName,candidate=join2(dir,safeName),i=1;while(existsSync2(candidate))candidate=join2(dir,`${stem}-${i}${ext}`),i++;return candidate}class DownloadManager{records=new Map;waiters=new Set;unsubs=[];downloadDir;constructor(downloadDir){this.downloadDir=resolve2(downloadDir)}get dir(){return this.downloadDir}get hasActiveDownloads(){for(let r of this.records.values())if(r.state==="inProgress")return!0;return!1}list(){return[...this.records.values()].sort((a,b)=>b.startedAt-a.startedAt)}completedSince(sinceMs){return[...this.records.values()].filter((r)=>r.state==="completed"&&(r.completedAt??0)>=sinceMs)}async attach(client){this.detach(),mkdirSync2(this.downloadDir,{recursive:!0});try{await client.send("Browser.setDownloadBehavior",{behavior:"allowAndName",downloadPath:this.downloadDir,eventsEnabled:!0})}catch{try{await client.send("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:this.downloadDir,eventsEnabled:!0})}catch{}}this.unsubs.push(client.on("Browser.downloadWillBegin",(params)=>{let guid=String(params.guid??"");if(!guid)return;let suggestedFilename=sanitizeFilename(String(params.suggestedFilename??"download.bin")),rec={guid,url:String(params.url??""),suggestedFilename,state:"inProgress",receivedBytes:0,totalBytes:0,startedAt:Date.now()};this.records.set(guid,rec),this.trimHistory()})),this.unsubs.push(client.on("Browser.downloadProgress",(params)=>{let guid=String(params.guid??""),rec=this.records.get(guid);if(!rec)return;rec.receivedBytes=Number(params.receivedBytes??rec.receivedBytes),rec.totalBytes=Number(params.totalBytes??rec.totalBytes);let state=String(params.state??"inProgress");if(state==="completed")rec.state="completed",rec.completedAt=Date.now(),this.finalizeFile(rec),this.notifyWaiters(rec);else if(state==="canceled")rec.state="canceled",rec.completedAt=Date.now(),this.notifyWaiters(rec)}))}detach(){for(let u of this.unsubs)u();this.unsubs.length=0;for(let w of this.waiters)clearTimeout(w.timer),w.reject(Error("Browser disconnected while waiting for download"));this.waiters.clear()}waitForDownload(opts={}){let timeoutMs=opts.timeoutMs??30000,sinceMs=opts.sinceMs??Date.now()-2000,pattern=opts.filenamePattern?safeCompileRegex(opts.filenamePattern,"i"):void 0;for(let rec of this.records.values())if(rec.state==="completed"&&(rec.completedAt??0)>=sinceMs&&(!pattern||pattern.test(rec.suggestedFilename)))return Promise.resolve(rec);return new Promise((resolvePromise,rejectPromise)=>{let waiter={pattern,sinceMs,resolve:resolvePromise,reject:rejectPromise,timer:setTimeout(()=>{this.waiters.delete(waiter),rejectPromise(Error(`Timed out after ${timeoutMs}ms waiting for download${opts.filenamePattern?` matching /${opts.filenamePattern}/`:""}`))},timeoutMs)};this.waiters.add(waiter)})}finalizeFile(rec){let guidPath=join2(this.downloadDir,rec.guid),directPath=join2(this.downloadDir,rec.suggestedFilename),finalPath;if(existsSync2(guidPath)){let dest=deduplicatePath(this.downloadDir,rec.suggestedFilename);try{renameSync(guidPath,dest),finalPath=dest}catch{finalPath=guidPath}}else if(existsSync2(directPath))finalPath=directPath;if(finalPath&&existsSync2(finalPath)){rec.path=finalPath;try{let st=statSync(finalPath);rec.sizeBytes=st.size;let hash=createHash("sha256");hash.update(readFileSync2(finalPath)),rec.sha256=hash.digest("hex")}catch{}}}notifyWaiters(rec){for(let w of[...this.waiters]){if(w.pattern&&!w.pattern.test(rec.suggestedFilename))continue;if((rec.completedAt??Date.now())<w.sinceMs)continue;if(this.waiters.delete(w),clearTimeout(w.timer),rec.state==="completed")w.resolve(rec);else w.reject(Error(`Download canceled: ${rec.suggestedFilename}`))}}trimHistory(){if(this.records.size<=50)return;let sorted=[...this.records.entries()].sort((a,b)=>a[1].startedAt-b[1].startedAt);for(let[k,v]of sorted){if(this.records.size<=50)break;if(v.state!=="inProgress")this.records.delete(k)}}}init_handoff();class IsolatedWorldManager{session;boundFrameId;cache=new Map;mainFrameId;unsubs=[];constructor(session,boundFrameId){this.session=session;this.boundFrameId=boundFrameId;this.unsubs.push(session.on("Page.frameNavigated",(params)=>{let frame=params.frame;if(!frame?.id)return;if(this.cache.delete(frame.id),!frame.parentId)this.mainFrameId=frame.id,this.cache.clear()})),this.unsubs.push(session.on("Page.frameDetached",(params)=>{let frameId=params.frameId;if(frameId)this.cache.delete(frameId)}))}dispose(){for(let u of this.unsubs)u();this.unsubs.length=0,this.cache.clear()}invalidate(frameId){if(frameId)this.cache.delete(frameId);else this.cache.clear(),this.mainFrameId=void 0}async getMainFrameId(){if(this.boundFrameId)return this.boundFrameId;if(this.mainFrameId)return this.mainFrameId;let id=(await this.session.send("Page.getFrameTree")).frameTree?.frame?.id;if(!id)throw Error("Unable to determine main frameId from Page.getFrameTree");return this.mainFrameId=id,id}async getContextId(frameId){let fid=frameId??await this.getMainFrameId(),cached=this.cache.get(fid);if(cached)return cached.contextId;let contextId=(await this.session.send("Page.createIsolatedWorld",{frameId:fid,worldName:"",grantUniveralAccess:!1})).executionContextId;return this.cache.set(fid,{frameId:fid,contextId}),contextId}async evaluate(expression,opts={}){let fid=opts.frameId??await this.getMainFrameId(),awaitPromise=opts.awaitPromise??!0,timeoutMs=opts.timeoutMs??15000;for(let attempt=0;attempt<2;attempt++){let contextId=await this.getContextId(fid);try{let res=await this.session.send("Runtime.evaluate",{contextId,expression,returnByValue:!0,awaitPromise,userGesture:!1},timeoutMs);if(res.exceptionDetails){let detail=res.exceptionDetails.exception?.description??String(res.exceptionDetails.exception?.value??res.exceptionDetails.text??"JS exception");throw Error(`Isolated eval error: ${detail}`)}return res.result?.value}catch(err){let msg=err instanceof Error?err.message:String(err);if((msg.includes("Cannot find context")||msg.includes("Execution context was destroyed")||msg.includes("No frame for given id"))&&attempt===0){if(this.cache.delete(fid),!opts.frameId)this.mainFrameId=void 0;continue}throw err}}throw Error("Isolated eval failed after retry")}async callFunctionOnNode(backendNodeId,functionDeclaration,args=[],opts={}){let fid=opts.frameId??await this.getMainFrameId(),timeoutMs=opts.timeoutMs??1e4;for(let attempt=0;attempt<2;attempt++){let contextId=await this.getContextId(fid),objectId;try{if(objectId=(await this.session.send("DOM.resolveNode",{backendNodeId,executionContextId:contextId},timeoutMs)).object?.objectId,!objectId)throw Error(`DOM.resolveNode returned no objectId for backendNodeId=${backendNodeId}`);let res=await this.session.send("Runtime.callFunctionOn",{objectId,functionDeclaration,arguments:args.map((v)=>({value:v})),returnByValue:!0,awaitPromise:!0},timeoutMs);if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description??res.exceptionDetails.text??"callFunctionOn failed");return res.result?.value}catch(err){let msg=err instanceof Error?err.message:String(err);if(attempt===0&&(msg.includes("Cannot find context")||msg.includes("Execution context"))){this.cache.delete(fid);continue}throw err}finally{if(objectId)this.session.send("Runtime.releaseObject",{objectId},3000).catch(()=>{})}}throw Error("callFunctionOnNode failed after retry")}}init_network();init_secret();init_stealth();class TabController{client;targetId;sessionId;daemonOwned;headlessRawUa;enableWebMcp;session;isolated;network;oopifs=new Map;webMcpTools=new Map;refMap=new Map;secretRedactor=new SecretRedactor;url="about:blank";title="";lastSnapshot;lastUsedAt=Date.now();nextDialogPolicy;activeOps=0;pendingDialogs=[];pendingPopups=[];unsubs=[];frameCounter=0;localFrames=new Map;attaching=new Map;queueTail=Promise.resolve();disposed=!1;constructor(client,targetId,sessionId,daemonOwned,headlessRawUa,enableWebMcp=!0){this.client=client;this.targetId=targetId;this.sessionId=sessionId;this.daemonOwned=daemonOwned;this.headlessRawUa=headlessRawUa;this.enableWebMcp=enableWebMcp;this.session=client.session(sessionId),this.isolated=new IsolatedWorldManager(this.session),this.network=new NetworkTap(this.session)}get isDisposed(){return this.disposed}async init(){if(await this.session.send("Page.enable"),await this.session.send("DOM.enable").catch(()=>{}),await this.network.enable(),await this.session.send("Emulation.setFocusEmulationEnabled",{enabled:!0}).catch(()=>{}),this.headlessRawUa)await applyHeadlessStealth(this.session,this.headlessRawUa).catch(()=>{});if(this.unsubs.push(this.session.on("Page.frameNavigated",(params)=>{let frame=params.frame;if(frame&&!frame.parentId&&frame.url)this.url=frame.url,this.webMcpTools.clear(),this.secretRedactor.clear()})),this.unsubs.push(this.session.on("Page.javascriptDialogOpening",(params)=>{let type=String(params.type??"alert"),message=String(params.message??""),policy=this.nextDialogPolicy;this.nextDialogPolicy=void 0;let accept=!1,promptText;if(type==="beforeunload")accept=!0;else if(policy)accept=policy.action==="accept",promptText=policy.promptText;else accept=type==="alert";this.pendingDialogs.push(`[${type} -> ${accept?"accepted":"dismissed"}]: "${message.slice(0,200)}"`),this.session.send("Page.handleJavaScriptDialog",promptText!==void 0?{accept,promptText}:{accept},3000).catch(()=>{})})),await this.watchFrames(this.session),this.enableWebMcp)this.unsubs.push(this.session.on("WebMCP.toolsAdded",(params)=>{let tools=Array.isArray(params.tools)?params.tools:[];for(let t of tools){let name=String(t.name??""),frameId=String(t.frameId??"main");if(!name)continue;this.webMcpTools.set(`${frameId}:${name}`,{name,description:String(t.description??""),inputSchema:t.inputSchema,frameId,annotations:t.annotations})}})),this.unsubs.push(this.session.on("WebMCP.toolsRemoved",(params)=>{let tools=Array.isArray(params.tools)?params.tools:[];for(let t of tools){let name=String(t.name??""),frameId=String(t.frameId??"main");this.webMcpTools.delete(`${frameId}:${name}`)}})),await this.session.send("WebMCP.enable").catch(()=>{})}async watchFrames(session){session.on("Target.attachedToTarget",({sessionId,targetInfo})=>{let info=targetInfo;if(this.disposed||info?.type!=="iframe"||!info.targetId)return;if(typeof sessionId!=="string"||this.oopifs.has(sessionId))return;let child=this.client.session(sessionId),frame={frameIndex:++this.frameCounter,frameId:info.targetId,targetId:info.targetId,sessionId,parentSessionId:session.sessionId,localChild:!1,url:info.url??"",session:child,isolated:new IsolatedWorldManager(child)};this.oopifs.set(sessionId,frame);let ready=Promise.all([this.watchFrames(child),child.send("Page.enable",{},5000).catch(()=>{}),child.send("DOM.enable",{},5000).catch(()=>{}),this.headlessRawUa&&applyHeadlessStealth(child,this.headlessRawUa).catch(()=>{})]).then(()=>{this.attaching.delete(sessionId)});this.attaching.set(sessionId,ready)}),session.on("Target.detachedFromTarget",({sessionId})=>{if(typeof sessionId==="string")this.detachOopif(sessionId)}),session.on("Page.frameDetached",({frameId})=>{let frame=this.localFrames.get(String(frameId));if(frame?.session===session)this.dropLocalFrame(frame)});let options={autoAttach:!0,waitForDebuggerOnStart:!1,flatten:!0};await session.send("Target.setAutoAttach",{...options,filter:[{type:"iframe",exclude:!1}]},5000).catch(()=>session.send("Target.setAutoAttach",options,5000).catch(()=>{}))}dropLocalFrame(frame){frame.isolated.dispose(),this.localFrames.delete(frame.frameId)}detachOopif(sessionId){let frame=this.oopifs.get(sessionId);if(!frame)return;this.oopifs.delete(sessionId),this.attaching.delete(sessionId);for(let child of this.oopifs.values())if(child.parentSessionId===sessionId)this.detachOopif(child.sessionId);for(let child of this.localFrames.values())if(child.sessionId===sessionId)this.dropLocalFrame(child);frame.isolated.dispose(),this.client.clearSessionListeners(sessionId)}async childFrames(){let deadline=Date.now()+5000;while(this.attaching.size&&Date.now()<deadline)await Promise.all(this.attaching.values());let roots=[this.session,...Array.from(this.oopifs.values(),(f)=>f.session)];return await Promise.all(roots.map(async(session)=>{let root=(await session.send("Page.getFrameTree",{},4000).catch(()=>{return}))?.frameTree,owner=this.oopifs.get(session.sessionId);if(!root||this.disposed||session!==this.session&&!owner)return;if(owner)owner.frameId=root.frame.id,owner.url=root.frame.url;let seen=new Set,visit=({frame,childFrames})=>{seen.add(frame.id);let existing=this.localFrames.get(frame.id);if(existing?.session===session)existing.url=frame.url;else{if(existing)this.dropLocalFrame(existing);this.localFrames.set(frame.id,{frameIndex:++this.frameCounter,frameId:frame.id,url:frame.url,session,sessionId:session.sessionId,localChild:!0,isolated:new IsolatedWorldManager(session,frame.id)})}childFrames?.forEach(visit)};root.childFrames?.forEach(visit);for(let f of this.localFrames.values())if(f.session===session&&!seen.has(f.frameId))this.dropLocalFrame(f)})),[...this.oopifs.values(),...this.localFrames.values()]}getOopifByFrameIndex(frameIndex){for(let f of this.oopifs.values())if(f.frameIndex===frameIndex)return f;return}getChildFrame(frameIndex){for(let f of this.localFrames.values())if(f.frameIndex===frameIndex)return f;return this.getOopifByFrameIndex(frameIndex)}recordPopup(tabId,url){if(this.pendingPopups.push({tabId,url,openedAt:Date.now()}),this.pendingPopups.length>20)this.pendingPopups.shift()}drainDialogs(){if(this.pendingDialogs.length===0)return[];return this.pendingDialogs.splice(0,this.pendingDialogs.length)}drainPopups(){if(this.pendingPopups.length===0)return[];return this.pendingPopups.splice(0,this.pendingPopups.length)}updateSnapshot(snap){if(this.secretRedactor.hasSecrets){for(let el of snap.elements){if(el.value)el.value=this.secretRedactor.redact(el.value);if(el.name)el.name=this.secretRedactor.redact(el.name)}snap.alerts=snap.alerts.map((a)=>this.secretRedactor.redact(a))}this.lastSnapshot=snap,this.url=snap.url||this.url,this.title=snap.title||this.title,this.refMap.clear();for(let el of snap.elements)this.refMap.set(el.ref,el)}getAllFrameUrls(){let urls=[this.url];for(let o of[...this.oopifs.values(),...this.localFrames.values()])if(o.url)urls.push(o.url);return urls}enqueue(fn){this.lastUsedAt=Date.now();let run=async()=>{this.activeOps++,this.lastUsedAt=Date.now();try{return await fn()}finally{this.activeOps--,this.lastUsedAt=Date.now()}},next=this.queueTail.then(run,run);return this.queueTail=next.catch(()=>{}),next}dispose(){if(this.disposed)return;this.disposed=!0,this.secretRedactor.clear();for(let u of this.unsubs)u();this.unsubs.length=0,this.isolated.dispose(),this.network.dispose();for(let o of this.oopifs.values())o.isolated.dispose(),this.client.clearSessionListeners(o.sessionId);this.oopifs.clear(),this.attaching.clear();for(let f of this.localFrames.values())this.dropLocalFrame(f);this.client.clearSessionListeners(this.sessionId)}}function readProcMemory(pid){if(platform5()!=="linux")return;try{let raw=readFileSync4(`/proc/${pid}/smaps_rollup`,"utf8"),rssMatch=raw.match(/^Rss:\s+(\d+)\s+kB/m),pssMatch=raw.match(/^Pss:\s+(\d+)\s+kB/m);if(rssMatch)return{rssMb:Number((Number(rssMatch[1])/1024).toFixed(1)),pssMb:pssMatch?Number((Number(pssMatch[1])/1024).toFixed(1)):void 0}}catch{try{let statm=readFileSync4(`/proc/${pid}/statm`,"utf8").trim().split(/\s+/),rssPages=Number(statm[1]??0);return{rssMb:Number((rssPages*4096/1048576).toFixed(1))}}catch{return}}return}function readProcessTreeMemory(rootPid){if(platform5()!=="linux")return;try{let pids=new Set([rootPid]),queue=[rootPid];while(queue.length>0){let pid=queue.shift();try{let children=readFileSync4(`/proc/${pid}/task/${pid}/children`,"utf8").trim().split(/\s+/).filter(Boolean);for(let c of children){let cpid=Number.parseInt(c,10);if(Number.isFinite(cpid)&&!pids.has(cpid))pids.add(cpid),queue.push(cpid)}}catch{}}let totalRss=0,totalPss=0,hasPss=!1;for(let p of pids){let m=readProcMemory(p);if(m){if(totalRss+=m.rssMb,m.pssMb!==void 0)totalPss+=m.pssMb,hasPss=!0}}return{rssMb:Number(totalRss.toFixed(1)),pssMb:hasPss?Number(totalPss.toFixed(1)):void 0}}catch{return}}function isPidAlive(pid){if(!Number.isFinite(pid)||pid<=0)return!1;try{return process.kill(pid,0),!0}catch(err){return err.code==="EPERM"}}async function allocateFreeLoopbackPort(){return new Promise((resolve,reject)=>{let srv=createServer();srv.unref(),srv.on("error",reject),srv.listen(0,"127.0.0.1",()=>{let addr=srv.address(),port=typeof addr==="object"&&addr?addr.port:0;srv.close(()=>resolve(port))})})}async function probeCdpEndpoint(endpointUrl,timeoutMs=200){if(endpointUrl.startsWith("ws://")||endpointUrl.startsWith("wss://"))return{webSocketDebuggerUrl:endpointUrl};let base=endpointUrl.replace(/\/+$/,""),ac=new AbortController,timer=setTimeout(()=>ac.abort(),timeoutMs);try{let resp=await fetch(`${base}/json/version`,{signal:ac.signal});if(!resp.ok)return null;let data=await resp.json();if(!data.webSocketDebuggerUrl)return null;return{webSocketDebuggerUrl:data.webSocketDebuggerUrl,product:data.Browser,userAgent:data["User-Agent"]}}catch{return null}finally{clearTimeout(timer)}}function inspectSingletonLock(userDataDir){let lockPath=join3(userDataDir,"SingletonLock"),linkTarget;try{lstatSync2(lockPath),linkTarget=readlinkSync(lockPath)}catch{return{exists:!1,alive:!1,cleaned:!1}}let lastDash=linkTarget.lastIndexOf("-");if(lastDash===-1)return{exists:!0,alive:!1,cleaned:!1};let lockHost=linkTarget.slice(0,lastDash),pid=Number.parseInt(linkTarget.slice(lastDash+1),10),localHost=hostname();if(lockHost===localHost&&Number.isFinite(pid)){if(isPidAlive(pid))return{exists:!0,alive:!0,pid,cleaned:!1};for(let f of["SingletonLock","SingletonSocket","SingletonCookie"]){let p=join3(userDataDir,f);try{unlinkSync(p)}catch{}}return{exists:!1,alive:!1,pid,cleaned:!0}}return{exists:!0,alive:!0,pid:Number.isFinite(pid)?pid:void 0,cleaned:!1}}class BrowserLifecycle{config;downloads;handoff;client;child;browserInfo;productVersion;rawUserAgent;currentMode;externalOwner=!1;browserStartedAt;daemonStartedAt=Date.now();lastActivityAt=Date.now();waitingForHuman=!1;idleInhibitors=new Set;tabs=new Map;attachingTabs=new Map;mcpSessionTabs=new Map;activeTabId;lifecycleMutex=Promise.resolve();tabAssignMutex=Promise.resolve();idleTimer;clientUnsubs=[];shuttingDown=!1;syncExitHandler;constructor(config,handoffOpts){this.config=config;this.currentMode=config.mode,this.downloads=new DownloadManager(config.downloadDir),this.handoff=new HandoffManager(this,handoffOpts),this.startIdleWatchdog(),this.syncExitHandler=()=>{if(this.child&&!this.externalOwner&&this.child.exitCode===null)try{this.child.kill("SIGTERM")}catch{}},process.on("exit",this.syncExitHandler)}get isRunning(){return Boolean(this.client?.isOpen)}get mode(){return this.currentMode}get isExternalOwner(){return this.externalOwner}get cdpClient(){return this.client}touchActivity(){this.lastActivityAt=Date.now()}getTab(targetId){return this.tabs.get(targetId)}get isIdleInhibited(){return this.idleInhibitors.size>0}get hasIdleTimerRunning(){return this.idleTimer!==void 0}inhibitIdle(key){if(this.idleInhibitors.add(key),this.touchActivity(),this.idleTimer)clearInterval(this.idleTimer),this.idleTimer=void 0}releaseIdle(key){if(this.idleInhibitors.delete(key),this.touchActivity(),this.idleInhibitors.size===0&&!this.idleTimer&&!this.shuttingDown)this.startIdleWatchdog()}isIdleSleepEligible(now=Date.now()){if(this.config.idleTimeoutSec<=0)return!1;if(!this.isRunning||this.externalOwner)return!1;if(this.waitingForHuman||this.isIdleInhibited||this.downloads.hasActiveDownloads)return!1;for(let tab of this.tabs.values())if(tab.activeOps>0)return!1;return(now-this.lastActivityAt)/1000>=this.config.idleTimeoutSec}async attachCdpClient(client,opts={}){await this.attachClient(client,opts.externalOwner??!1,void 0,opts.product,opts.userAgent)}setWaitingForHuman(waiting){this.waitingForHuman=waiting,this.touchActivity()}setIdleTimeout(seconds){this.config.idleTimeoutSec=Math.max(0,seconds),this.touchActivity()}withMutex(fn){let next=this.lifecycleMutex.then(fn,fn);return this.lifecycleMutex=next.catch(()=>{}),next}withTabAssignMutex(fn){let next=this.tabAssignMutex.then(fn,fn);return this.tabAssignMutex=next.catch(()=>{}),next}async ensureBrowser(requestedMode){if(this.touchActivity(),this.client?.isOpen)return this.client;return this.withMutex(async()=>{if(this.client?.isOpen)return this.client;let mode=requestedMode??this.config.mode;if(this.currentMode=mode,this.config.cdpUrl){let info=await probeCdpEndpoint(this.config.cdpUrl,3000);if(!info)throw Error(`Could not connect to CDP endpoint: ${this.config.cdpUrl}`);let transport=await WsTransport.connect(info.webSocketDebuggerUrl);return await this.attachClient(new CdpClient(transport),!0,void 0,info.product,info.userAgent),this.client}mkdirSync3(this.config.userDataDir,{recursive:!0});let lock=inspectSingletonLock(this.config.userDataDir);if(lock.alive){if(this.config.attachPort>0){let probe=await probeCdpEndpoint(`http://127.0.0.1:${this.config.attachPort}`,300);if(probe){let transport=await WsTransport.connect(probe.webSocketDebuggerUrl);return await this.attachClient(new CdpClient(transport),!0,void 0,probe.product,probe.userAgent),this.client}}throw Error(`Profile "${this.config.userDataDir}" is already locked by running browser PID ${lock.pid??"unknown"} without an active CDP port. Close it, pass --cdp-url, or choose a separate --user-data-dir.`)}let detected=detectBrowser(this.config.browser);if(this.browserInfo=detected,this.config.transport==="pipe")await this.spawnPipeBrowser(detected,mode);else await this.spawnWsBrowser(detected,mode);return this.client})}async spawnPipeBrowser(detected,mode){let args=buildLaunchArgs({browser:detected,config:this.config,mode,transport:"pipe"}),child=spawn(detected.path,args,{stdio:["ignore","ignore","pipe","pipe","pipe"],detached:!1}),stderrTail="";child.stderr?.on("data",(d)=>{stderrTail=(stderrTail+d.toString("utf8")).slice(-2000)});let fd3=child.stdio[3],fd4=child.stdio[4];if(!fd3||!fd4)throw child.kill("SIGKILL"),Error("Failed to open FD 3/4 anonymous pipes for --remote-debugging-pipe");let transport=new PipeTransport(fd3,fd4),client=new CdpClient(transport),earlyExit=null,onExit=(code,sig)=>{earlyExit=`code=${code} signal=${sig}`,transport.close()};child.once("exit",onExit);try{let ver=await client.send("Browser.getVersion",{},void 0,12000);child.off("exit",onExit),await this.attachClient(client,!1,child,ver.product,ver.userAgent)}catch(err){child.off("exit",onExit),client.close(),this.killChildQuietly(child);let detail=earlyExit?` (${earlyExit})`:"",stderrMsg=stderrTail.trim()?`
Browser stderr: ${stderrTail.trim().slice(-400)}`:"";throw Error(`Failed to start ${detected.name} via --remote-debugging-pipe${detail}: ${err instanceof Error?err.message:String(err)}${stderrMsg}`)}}async spawnWsBrowser(detected,mode){let wsPort=this.config.wsPort>0?this.config.wsPort:await allocateFreeLoopbackPort(),args=buildLaunchArgs({browser:detected,config:this.config,mode,transport:"ws",wsPort}),child=spawn(detected.path,args,{stdio:["ignore","ignore","pipe"],detached:!1}),stderrTail="";child.stderr?.on("data",(d)=>{stderrTail=(stderrTail+d.toString("utf8")).slice(-2000)});let exited=!1;child.once("exit",()=>{exited=!0});let deadline=Date.now()+1e4,info=null;while(Date.now()<deadline&&!exited){if(info=await probeCdpEndpoint(`http://127.0.0.1:${wsPort}`,150),info)break;await new Promise((r)=>setTimeout(r,25))}if(!info)throw this.killChildQuietly(child),Error(`Timed out waiting for ${detected.name} CDP WebSocket on 127.0.0.1:${wsPort}`+(stderrTail.trim()?`
Browser stderr: ${stderrTail.trim().slice(-400)}`:""));let transport=await WsTransport.connect(info.webSocketDebuggerUrl),client=new CdpClient(transport);await this.attachClient(client,!1,child,info.product,info.userAgent)}async attachClient(client,externalOwner,child,product,userAgent){if(this.client=client,this.externalOwner=externalOwner,this.child=child,this.productVersion=product,this.rawUserAgent=userAgent,this.browserStartedAt=Date.now(),this.waitingForHuman=!1,this.touchActivity(),!this.productVersion||!this.rawUserAgent)try{let ver=await client.send("Browser.getVersion");this.productVersion=ver.product??this.productVersion,this.rawUserAgent=ver.userAgent??this.rawUserAgent}catch{}if(await client.send("Target.setDiscoverTargets",{discover:!0}).catch(()=>{}),this.clientUnsubs=[client.on("Target.targetCreated",(params)=>{let info=params.targetInfo??{};if(info.type!=="page"||!info.targetId)return;if(info.openerId&&this.tabs.has(info.openerId))this.tabs.get(info.openerId).recordPopup(info.targetId,info.url??"about:blank"),this.attachTabById(info.targetId,!0).catch(()=>{})}),client.on("Target.targetDestroyed",(params)=>{let targetId=String(params.targetId??"");this.handoff.handleTabClosed(targetId).catch(()=>{});let tab=this.tabs.get(targetId);if(tab){tab.dispose(),this.tabs.delete(targetId);for(let[sid,tid]of this.mcpSessionTabs)if(tid===targetId)this.mcpSessionTabs.delete(sid);if(this.activeTabId===targetId)this.activeTabId=this.tabs.keys().next().value}}),client.onClose(()=>{this.handleDisconnect()})],child)child.once("exit",()=>{this.handleDisconnect()});await this.downloads.attach(client)}handleDisconnect(){this.handoff.handleBrowserDisconnected().catch(()=>{});for(let u of this.clientUnsubs)u();this.clientUnsubs=[];for(let tab of this.tabs.values())tab.dispose();this.tabs.clear(),this.mcpSessionTabs.clear(),this.activeTabId=void 0,this.downloads.detach(),this.client=void 0,this.child=void 0,this.browserStartedAt=void 0,this.externalOwner=!1}async resolveTab(opts={}){if(await this.ensureBrowser(opts.mode),opts.tabId){let existing=this.tabs.get(opts.tabId);if(existing&&!existing.isDisposed)return this.activeTabId=existing.targetId,existing.lastUsedAt=Date.now(),existing;return this.attachTabById(opts.tabId,!1)}if(opts.mcpSessionId){let sid=opts.mcpSessionId;return this.withTabAssignMutex(async()=>{let boundId=this.mcpSessionTabs.get(sid);if(boundId){let boundTab=this.tabs.get(boundId);if(boundTab&&!boundTab.isDisposed)return boundTab.lastUsedAt=Date.now(),boundTab;this.mcpSessionTabs.delete(sid)}let claimedIds=new Set(this.mcpSessionTabs.values()),unclaimedBlank=(await this.listPageTargets()).find((t)=>!claimedIds.has(t.targetId)&&(t.url==="about:blank"||t.url===""||t.url==="chrome://newtab/"));if(unclaimedBlank&&this.mcpSessionTabs.size===0){let tab=await this.attachTabById(unclaimedBlank.targetId,!this.externalOwner);return this.mcpSessionTabs.set(sid,tab.targetId),this.activeTabId=tab.targetId,tab}let fresh=await this.createTab("about:blank");return this.mcpSessionTabs.set(sid,fresh.targetId),this.activeTabId=fresh.targetId,fresh})}if(this.activeTabId){let active=this.tabs.get(this.activeTabId);if(active&&!active.isDisposed)return active.lastUsedAt=Date.now(),active}let first=(await this.listPageTargets())[0];if(first){let tab=await this.attachTabById(first.targetId,!this.externalOwner);return this.activeTabId=tab.targetId,tab}let created=await this.createTab("about:blank");return this.activeTabId=created.targetId,created}async listPageTargets(){if(!this.client?.isOpen)return[];return((await this.client.send("Target.getTargets")).targetInfos??[]).filter((t)=>t.type==="page").map((p)=>{let tab=this.tabs.get(p.targetId);return{targetId:p.targetId,url:tab?.url||p.url,title:tab?.title||p.title,attached:Boolean(tab),active:p.targetId===this.activeTabId}})}async attachTabById(targetId,daemonOwned){let existing=this.tabs.get(targetId);if(existing&&!existing.isDisposed)return existing;let inFlight=this.attachingTabs.get(targetId);if(inFlight)return inFlight;if(!this.client?.isOpen)throw Error("Browser is not running");let promise=(async()=>{let{sessionId}=await this.client.send("Target.attachToTarget",{targetId,flatten:!0}),headlessUa=this.currentMode==="headless"?this.rawUserAgent:void 0,tab=new TabController(this.client,targetId,sessionId,daemonOwned,headlessUa,this.config.enableWebMCP);return this.tabs.set(targetId,tab),await tab.init(),tab})();this.attachingTabs.set(targetId,promise);try{return await promise}finally{this.attachingTabs.delete(targetId)}}async createTab(url="about:blank",opts={}){if(await this.ensureBrowser(),opts.enforceCap!==!1)await this.enforceTabCap();let{targetId}=await this.client.send("Target.createTarget",{url}),tab=await this.attachTabById(targetId,!0);return tab.url=url,this.activeTabId=targetId,tab}async focusTab(targetId){await this.ensureBrowser(),await this.client.send("Target.activateTarget",{targetId});let tab=await this.attachTabById(targetId,!1);return this.activeTabId=targetId,tab}async closeTab(targetId){if(!this.client?.isOpen)return!1;await this.handoff.handleTabClosed(targetId).catch(()=>{}),this.tabs.get(targetId)?.dispose(),this.tabs.delete(targetId);for(let[sid,tid]of this.mcpSessionTabs)if(tid===targetId)this.mcpSessionTabs.delete(sid);if(this.activeTabId===targetId)this.activeTabId=this.tabs.keys().next().value;try{return await this.client.send("Target.closeTarget",{targetId},void 0,5000),!0}catch{return!1}}async releaseMcpSession(mcpSessionId){let tabId=this.mcpSessionTabs.get(mcpSessionId);if(this.mcpSessionTabs.delete(mcpSessionId),!tabId)return;let tab=this.tabs.get(tabId);if(tab&&tab.daemonOwned&&this.tabs.size>1&&!this.handoff.hasActiveForTab(tabId))await this.closeTab(tabId).catch(()=>{})}async enforceTabCap(){if(this.tabs.size<this.config.maxTabs)return;let claimed=new Set(this.mcpSessionTabs.values()),candidates=[...this.tabs.values()].filter((t)=>t.daemonOwned&&t.activeOps===0&&!claimed.has(t.targetId)&&!this.handoff.hasActiveForTab(t.targetId)).sort((a,b)=>a.lastUsedAt-b.lastUsedAt);while(this.tabs.size>=this.config.maxTabs&&candidates.length>0){let victim=candidates.shift();await this.closeTab(victim.targetId).catch(()=>{})}}async sleep(){return this.withMutex(async()=>{let t0=performance.now();if(!this.client?.isOpen)return{closed:!1,externalOwner:!1,elapsedMs:0};let wasExternal=this.externalOwner,client=this.client,child=this.child;if(wasExternal)return client.close(),this.handleDisconnect(),{closed:!1,externalOwner:!0,elapsedMs:Math.round(performance.now()-t0)};let exitPromise=child?new Promise((resolve)=>{if(child.exitCode!==null||child.killed){resolve();return}child.once("exit",()=>resolve())}):Promise.resolve();if(await client.send("Browser.close",{},void 0,3000).catch(()=>{}),child&&child.exitCode===null){if(!await Promise.race([exitPromise.then(()=>!0),new Promise((r)=>setTimeout(()=>r(!1),3000))])){try{child.kill("SIGTERM")}catch{}if(!await Promise.race([exitPromise.then(()=>!0),new Promise((r)=>setTimeout(()=>r(!1),3000))]))try{child.kill("SIGKILL")}catch{}}}return client.close(),this.handleDisconnect(),{closed:!0,externalOwner:!1,elapsedMs:Math.round(performance.now()-t0)}})}async handoffGui(tabId){let t0=performance.now();if(this.waitingForHuman=!0,this.isRunning&&this.currentMode==="gui"){let targetTab=(tabId?this.tabs.get(tabId):void 0)??(this.activeTabId?this.tabs.get(this.activeTabId):void 0),url=targetTab?.url??"about:blank";if(targetTab)await this.client?.send("Target.activateTarget",{targetId:targetTab.targetId}).catch(()=>{});return{mode:"gui",handoffMs:Math.round(performance.now()-t0),url,rdpReady:!0}}let resumeUrl="about:blank";if(this.isRunning)resumeUrl=((tabId?this.tabs.get(tabId):void 0)??(this.activeTabId?this.tabs.get(this.activeTabId):void 0))?.url??"about:blank",await this.sleep();await this.ensureBrowser("gui");let tab=await this.resolveTab({mode:"gui"});if(resumeUrl&&resumeUrl!=="about:blank")await tab.session.send("Page.navigate",{url:resumeUrl}).catch(()=>{}),tab.url=resumeUrl;return this.waitingForHuman=!0,{mode:"gui",handoffMs:Math.round(performance.now()-t0),url:resumeUrl,rdpReady:!0}}async getStatus(){let daemonMem=readProcMemory(process.pid)??{rssMb:Number((process.memoryUsage().rss/1048576).toFixed(1))},browserMem=this.child?.pid?readProcessTreeMemory(this.child.pid):void 0,webMcpCount=0;for(let t of this.tabs.values())webMcpCount+=t.webMcpTools.size;let targets=this.isRunning?await this.listPageTargets():[];return{running:this.isRunning,externalOwner:this.externalOwner,mode:this.currentMode,transport:this.client?.transport.kind??this.config.transport,browser:this.browserInfo?{name:this.browserInfo.name,kind:this.browserInfo.kind,path:this.browserInfo.path,product:this.productVersion}:this.productVersion?{name:"External CDP",kind:"unknown",path:this.config.cdpUrl??"",product:this.productVersion}:void 0,pid:this.child?.pid,uptimeSec:Math.round((Date.now()-this.daemonStartedAt)/1000),browserUptimeSec:this.browserStartedAt?Math.round((Date.now()-this.browserStartedAt)/1000):void 0,idleSec:Math.round((Date.now()-this.lastActivityAt)/1000),idleTimeoutSec:this.config.idleTimeoutSec,waitingForHuman:this.waitingForHuman||this.isIdleInhibited,activeTabs:targets.length,activeDownloads:this.downloads.hasActiveDownloads?1:0,activeHandoffs:this.handoff.activeCount,webMcpTools:webMcpCount,daemonMemory:daemonMem,browserMemory:browserMem,cdpStats:this.client?{commandCount:this.client.stats.commandCount,pendingCount:this.client.stats.pendingCount,runtimeEnableAttempts:this.client.stats.runtimeEnableAttempts}:void 0}}async getCookiesSummary(domainFilter){await this.ensureBrowser();let all=(await this.client.send("Storage.getCookies")).cookies??[],filterLower=domainFilter?.toLowerCase(),byDomain=new Map,total=0;for(let c of all){if(filterLower&&!c.domain.toLowerCase().includes(filterLower))continue;total++;let entry=byDomain.get(c.domain)??{count:0,secure:0,httpOnly:0};if(entry.count++,c.secure)entry.secure++;if(c.httpOnly)entry.httpOnly++;byDomain.set(c.domain,entry)}let domains=[...byDomain.entries()].map(([domain,stats])=>({domain,...stats})).sort((a,b)=>b.count-a.count).slice(0,40);return{total,domains}}async shutdown(){if(this.shuttingDown)return;if(this.shuttingDown=!0,process.off("exit",this.syncExitHandler),await this.handoff.disposeAll().catch(()=>{}),this.idleTimer)clearInterval(this.idleTimer),this.idleTimer=void 0;await this.sleep().catch(()=>{})}startIdleWatchdog(){if(this.idleTimer||this.shuttingDown||this.isIdleInhibited)return;this.idleTimer=setInterval(()=>{if(this.isIdleSleepEligible())this.sleep().catch(()=>{})},1e4),this.idleTimer.unref()}killChildQuietly(child){try{child.kill("SIGTERM")}catch{}setTimeout(()=>{if(child.exitCode===null)try{child.kill("SIGKILL")}catch{}},2000).unref()}}import{randomBytes as randomBytes2}from"node:crypto";import{existsSync as existsSync5,mkdirSync as mkdirSync4,readFileSync as readFileSync5,chmodSync,writeFileSync}from"node:fs";import{homedir,platform as platform6,tmpdir as tmpdir2}from"node:os";import{join as join4,resolve as resolve3}from"node:path";function getConfigDir(){let xdg=process.env.XDG_CONFIG_HOME;if(xdg&&xdg.trim().length>0)return join4(xdg,"rawcdp");if(platform6()==="darwin")return join4(homedir(),"Library","Application Support","rawcdp");return join4(homedir(),".config","rawcdp")}function hasGuiDisplay(){if(platform6()==="darwin"||platform6()==="win32")return!0;return Boolean(process.env.WAYLAND_DISPLAY||process.env.DISPLAY)}function defaultSecretDirs(){let dirs=[],add=(p)=>{if(!p||!p.trim())return;let resolved=resolve3(p.trim());if(!dirs.includes(resolved))dirs.push(resolved)};add(tmpdir2()),add("/tmp"),add(process.env.XDG_RUNTIME_DIR),add(join4(homedir(),".t3","userdata","secrets","files"));let extra=process.env.RAWCDP_SECRET_DIRS;if(extra){let sep=platform6()==="win32"?";":":";for(let part of extra.split(sep))add(part)}return dirs}function loadOrCreateToken(tokenFile,explicitToken){if(explicitToken&&explicitToken.trim().length>0)return explicitToken.trim();let envToken=process.env.RAWCDP_TOKEN;if(envToken&&envToken.trim().length>0)return envToken.trim();if(existsSync5(tokenFile)){let existing=readFileSync5(tokenFile,"utf8").trim();if(existing.length>=16)return existing}let dir=resolve3(tokenFile,"..");mkdirSync4(dir,{recursive:!0,mode:448});let fresh=randomBytes2(32).toString("hex");writeFileSync(tokenFile,`${fresh}
`,{mode:384});try{chmodSync(tokenFile,384)}catch{}return fresh}function readExistingToken(tokenFile,explicitToken){if(explicitToken&&explicitToken.trim().length>0)return explicitToken.trim();let envToken=process.env.RAWCDP_TOKEN;if(envToken&&envToken.trim().length>0)return envToken.trim();if(existsSync5(tokenFile)){let existing=readFileSync5(tokenFile,"utf8").trim();if(existing.length>0)return existing}return}function isLoopbackHost(host){let h=host.trim().toLowerCase().replace(/^\[|\]$/g,"");return h==="127.0.0.1"||h==="localhost"||h==="::1"}function parseBoolEnv(name,fallback){let v=process.env[name];if(v===void 0)return fallback;let s=v.trim().toLowerCase();if(s==="1"||s==="true"||s==="yes"||s==="on")return!0;if(s==="0"||s==="false"||s==="no"||s==="off")return!1;return fallback}function parseIntEnv(name,fallback){let v=process.env[name];if(v===void 0||v.trim()==="")return fallback;let n=Number.parseInt(v,10);return Number.isFinite(n)?n:fallback}function resolveConfig(overrides={},createToken=!1){let cfgDir=getConfigDir(),tokenFile=overrides.tokenFile??process.env.RAWCDP_TOKEN_FILE??join4(cfgDir,"token"),token=createToken?loadOrCreateToken(tokenFile,overrides.token):readExistingToken(tokenFile,overrides.token)??"",host=overrides.host??process.env.RAWCDP_HOST??"127.0.0.1",allowRemote=overrides.allowRemote??parseBoolEnv("RAWCDP_ALLOW_REMOTE",!1);if(!allowRemote&&!isLoopbackHost(host))throw Error(`Refusing to bind non-loopback host "${host}" without explicit allowRemote (--allow-remote).`);let rawMode=(overrides.mode??process.env.RAWCDP_MODE)?.toLowerCase(),mode=rawMode==="headless"?"headless":rawMode==="gui"?"gui":hasGuiDisplay()?"gui":"headless",transport=(overrides.transport??process.env.RAWCDP_TRANSPORT)?.toLowerCase()==="ws"?"ws":"pipe",cdpUrl=overrides.cdpUrl??process.env.RAWCDP_CDP_URL??void 0,rawHookUrl=overrides.handoffHookUrl??process.env.RAWCDP_HANDOFF_HOOK_URL,rawHookTokenFile=overrides.handoffHookTokenFile??process.env.RAWCDP_HANDOFF_HOOK_TOKEN_FILE,rawHookHeader=overrides.handoffHookHeader??process.env.RAWCDP_HANDOFF_HOOK_HEADER,secretDirs=overrides.secretDirs?[...new Set([...defaultSecretDirs(),...overrides.secretDirs.map((d)=>resolve3(d))])]:defaultSecretDirs();return{host,port:overrides.port??parseIntEnv("RAWCDP_PORT",9223),allowRemote,token,tokenFile,browser:overrides.browser??process.env.RAWCDP_BROWSER??"auto",userDataDir:overrides.userDataDir??process.env.RAWCDP_USER_DATA_DIR??join4(cfgDir,"profile"),cdpUrl:cdpUrl&&cdpUrl.trim().length>0?cdpUrl.trim():void 0,attachPort:overrides.attachPort??parseIntEnv("RAWCDP_ATTACH_PORT",9222),mode,transport,wsPort:overrides.wsPort??parseIntEnv("RAWCDP_WS_PORT",0),idleTimeoutSec:overrides.idleTimeoutSec??parseIntEnv("RAWCDP_IDLE_TIMEOUT",180),maxTabs:overrides.maxTabs??parseIntEnv("RAWCDP_MAX_TABS",6),downloadDir:overrides.downloadDir??process.env.RAWCDP_DOWNLOAD_DIR??join4(homedir(),"Downloads","rawcdp"),secretDirs,disableHeliumNoise:overrides.disableHeliumNoise??parseBoolEnv("RAWCDP_DISABLE_HELIUM_NOISE",!1),enableWebMCP:overrides.enableWebMCP??parseBoolEnv("RAWCDP_ENABLE_WEBMCP",!0),splitClientHello:overrides.splitClientHello??parseBoolEnv("RAWCDP_SPLIT_CLIENT_HELLO",!1),enableFetchTool:overrides.enableFetchTool??parseBoolEnv("RAWCDP_ENABLE_FETCH",!1),autoDaemon:overrides.autoDaemon??parseBoolEnv("RAWCDP_AUTO_DAEMON",!0),debug:overrides.debug??parseBoolEnv("RAWCDP_DEBUG",!1),handoffHookUrl:rawHookUrl&&rawHookUrl.trim().length>0?rawHookUrl.trim():void 0,handoffHookTokenFile:rawHookTokenFile&&rawHookTokenFile.trim().length>0?rawHookTokenFile.trim():void 0,handoffHookHeader:rawHookHeader&&rawHookHeader.trim().length>0?rawHookHeader.trim():void 0}}import{createHash as createHash3,randomBytes as randomBytes3,randomUUID,timingSafeEqual}from"node:crypto";import{createServer as createNodeHttpServer}from"node:http";init_handoff();function escapeHtml(s){return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function safeJsonForScript(obj){return JSON.stringify(obj).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026")}function renderHandoffViewerHtml(summary){let titleText=escapeHtml(summary.domain||summary.url||"Remote Browser Handoff"),initialJson=safeJsonForScript(summary);return`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover" />
<meta name="referrer" content="no-referrer" />
<title>rawcdp Handoff — ${titleText}</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #0b0e14;
    --surface: #131823;
    --surface-2: #1b2232;
    --border: #263044;
    --text: #e6edf7;
    --muted: #8b9bb4;
    --accent: #3b82f6;
    --green: #16a34a;
    --green-hover: #15803d;
    --red: #dc2626;
    --amber: #d97706;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0; padding: 0; height: 100%; width: 100%;
    background: var(--bg); color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    overflow: hidden;
  }
  .app {
    display: flex; flex-direction: column; height: 100dvh; width: 100vw;
  }
  .topbar {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    padding: 8px 10px; background: var(--surface); border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .nav-group, .action-group { display: flex; align-items: center; gap: 6px; }
  .url-box {
    flex: 1 1 180px; min-width: 120px;
    background: var(--bg); border: 1px solid var(--border); border-radius: 8px;
    padding: 6px 10px; font-size: 12px; color: var(--muted);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .reason-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 6px 12px; background: var(--surface-2); border-bottom: 1px solid var(--border);
    font-size: 13px; flex-shrink: 0;
  }
  .reason-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; font-size: 12px; color: var(--muted); }
  .pill {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; text-transform: uppercase;
    background: #1e293b; color: var(--text);
  }
  .pill.active { background: rgba(22, 163, 74, 0.2); color: #4ade80; }
  .pill.done { background: rgba(59, 130, 246, 0.2); color: #93c5fd; }
  .pill.cancelled, .pill.expired { background: rgba(220, 38, 38, 0.2); color: #fca5a5; }
  button {
    appearance: none; border: 1px solid var(--border); background: var(--surface-2);
    color: var(--text); border-radius: 8px; padding: 6px 10px; font-size: 13px; font-weight: 500;
    cursor: pointer; touch-action: manipulation; line-height: 1.2;
  }
  button:active { opacity: 0.8; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--green); border-color: var(--green); color: #fff; font-weight: 600; }
  button.primary:hover:not(:disabled) { background: var(--green-hover); }
  button.danger { background: rgba(220, 38, 38, 0.16); border-color: rgba(220, 38, 38, 0.45); color: #fca5a5; }
  button.zoom-btn { background: rgba(59, 130, 246, 0.18); border-color: rgba(59, 130, 246, 0.5); color: #93c5fd; }
  button.zoom-btn.on { background: var(--accent); border-color: var(--accent); color: #fff; }
  .stage-wrap {
    position: relative; flex: 1 1 auto; min-height: 0;
    display: flex; align-items: center; justify-content: center;
    background: #05070b; overflow: hidden; touch-action: none; outline: none;
  }
  .frame-box {
    position: relative; max-width: 100%; max-height: 100%;
    overflow: hidden; user-select: none; -webkit-user-select: none;
    cursor: crosshair; box-shadow: 0 12px 40px rgba(0,0,0,0.6);
  }
  #screen {
    display: block; max-width: 100vw; max-height: 100%; width: auto; height: auto;
    pointer-events: none; transform-origin: 0 0; will-change: transform;
  }
  .overlay-banner {
    position: absolute; inset: 0; display: none;
    align-items: center; justify-content: center; flex-direction: column; gap: 8px;
    background: rgba(5, 7, 11, 0.82); backdrop-filter: blur(4px); text-align: center; padding: 20px;
  }
  .overlay-banner.show { display: flex; }
  .overlay-banner h2 { margin: 0; font-size: 20px; }
  .overlay-banner p { margin: 0; font-size: 13px; color: var(--muted); max-width: 420px; }
  .click-dot {
    position: fixed; width: 18px; height: 18px; border-radius: 50%;
    border: 2px solid #60a5fa; background: rgba(59,130,246,0.28);
    transform: translate(-50%, -50%) scale(0.6); pointer-events: none;
    animation: tap 320ms ease-out forwards; z-index: 50;
  }
  @keyframes tap {
    to { transform: translate(-50%, -50%) scale(1.6); opacity: 0; }
  }
  .controls {
    display: flex; flex-direction: column; gap: 6px;
    padding: 8px 10px calc(8px + env(safe-area-inset-bottom));
    background: var(--surface); border-top: 1px solid var(--border); flex-shrink: 0;
  }
  .input-row { display: flex; gap: 6px; align-items: center; }
  .input-row input {
    flex: 1 1 auto; min-width: 0; padding: 8px 10px;
    background: var(--bg); color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; font-size: 15px; outline: none;
  }
  .input-row input:focus { border-color: var(--accent); }
  .keys-row {
    display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px;
    scrollbar-width: none;
  }
  .keys-row::-webkit-scrollbar { display: none; }
  .keys-row button { flex-shrink: 0; font-size: 12px; padding: 5px 9px; }
  .hidden { display: none !important; }
</style>
</head>
<body>
<div class="app">
  <div class="topbar">
    <div class="nav-group">
      <button id="btn-back" title="Back" aria-label="Back">&#8592;</button>
      <button id="btn-fwd" title="Forward" aria-label="Forward">&#8594;</button>
      <button id="btn-reload" title="Reload" aria-label="Reload">&#8635;</button>
    </div>
    <div id="url-display" class="url-box" title=""></div>
    <div class="action-group">
      <button id="btn-zoom" class="zoom-btn hidden">Zoom CAPTCHA</button>
      <button id="btn-done" class="primary">Done</button>
      <button id="btn-cancel" class="danger">Cancel</button>
    </div>
  </div>
  <div class="reason-bar">
    <div id="reason-text" class="reason-text"></div>
    <div class="meta-right">
      <span id="conn-state">connecting...</span>
      <span id="ttl-text"></span>
      <span id="status-pill" class="pill active">active</span>
    </div>
  </div>
  <div id="stage" class="stage-wrap" tabindex="0">
    <div id="frame-box" class="frame-box">
      <img id="screen" alt="Live browser view" draggable="false" />
    </div>
    <div id="overlay" class="overlay-banner">
      <h2 id="overlay-title">Waiting for frame...</h2>
      <p id="overlay-msg">Connecting to live browser session.</p>
    </div>
  </div>
  <div class="controls">
    <div class="input-row">
      <input id="text-input" type="text" placeholder="Type text, OTP, or password..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" />
      <button id="btn-mask" title="Toggle secret mask" aria-label="Toggle mask">Hide</button>
      <button id="btn-send">Send</button>
    </div>
    <div class="keys-row">
      <button data-key="Enter">Enter</button>
      <button data-key="Backspace">Backspace</button>
      <button data-key="Tab">Tab</button>
      <button data-key="Escape">Esc</button>
      <button data-key="ArrowUp">&#8593;</button>
      <button data-key="ArrowDown">&#8595;</button>
      <button data-key="ArrowLeft">&#8592;</button>
      <button data-key="ArrowRight">&#8594;</button>
      <button data-key="Delete">Del</button>
      <button id="btn-scroll-up">Scroll &#8593;</button>
      <button id="btn-scroll-down">Scroll &#8595;</button>
    </div>
  </div>
</div>
<script>
(() => {
  const initialState = ${initialJson};
  const sessionId = initialState.id;

  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";
  if (params.has("token") && window.history && window.history.replaceState) {
    params.delete("token");
    const cleanQuery = params.toString();
    const cleanUrl = window.location.pathname + (cleanQuery ? "?" + cleanQuery : "") + window.location.hash;
    window.history.replaceState(null, "", cleanUrl);
  }

  const basePath = "/handoff/" + encodeURIComponent(sessionId);
  const authHeaders = () => {
    const h = {};
    if (token) h["Authorization"] = "Bearer " + token;
    return h;
  };

  let state = initialState;
  let deviceW = (state.viewport && state.viewport.width) || 1280;
  let deviceH = (state.viewport && state.viewport.height) || 800;
  let hasFrame = false;
  let zoomed = false;
  let zoomView = null; // { scale, tx, ty } in CSS pixels relative to unzoomed img rect
  let streamAbort = null;

  const elUrl = document.getElementById("url-display");
  const elReason = document.getElementById("reason-text");
  const elConn = document.getElementById("conn-state");
  const elTtl = document.getElementById("ttl-text");
  const elPill = document.getElementById("status-pill");
  const elStage = document.getElementById("stage");
  const elBox = document.getElementById("frame-box");
  const elImg = document.getElementById("screen");
  const elOverlay = document.getElementById("overlay");
  const elOverlayTitle = document.getElementById("overlay-title");
  const elOverlayMsg = document.getElementById("overlay-msg");
  const elZoom = document.getElementById("btn-zoom");
  const elDone = document.getElementById("btn-done");
  const elCancel = document.getElementById("btn-cancel");
  const elInput = document.getElementById("text-input");
  const elMask = document.getElementById("btn-mask");
  const elSend = document.getElementById("btn-send");

  function updateTtl() {
    if (!state || state.status !== "active") {
      elTtl.textContent = "";
      return;
    }
    const rem = Math.max(0, Math.ceil((state.expires_at - Date.now()) / 1000));
    const m = Math.floor(rem / 60);
    const s = rem % 60;
    elTtl.textContent = m + ":" + String(s).padStart(2, "0");
  }
  setInterval(updateTtl, 1000);

  function applyZoomTransform() {
    if (!zoomed || !state.captcha_rect || !hasFrame) {
      elImg.style.transform = "";
      zoomView = null;
      elZoom.classList.remove("on");
      return;
    }
    const rect = elBox.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const c = state.captcha_rect;
    const padX = Math.max(24, c.width * 0.15);
    const padY = Math.max(24, c.height * 0.15);
    const targetW = Math.min(deviceW, c.width + padX * 2);
    const targetH = Math.min(deviceH, c.height + padY * 2);
    const scale = Math.max(1, Math.min(4, Math.min(deviceW / targetW, deviceH / targetH)));
    const cx = (c.x + c.width / 2) / deviceW;
    const cy = (c.y + c.height / 2) / deviceH;
    const tx = Math.min(0, Math.max(rect.width * (1 - scale), rect.width * (0.5 - cx * scale)));
    const ty = Math.min(0, Math.max(rect.height * (1 - scale), rect.height * (0.5 - cy * scale)));
    zoomView = { scale, tx, ty };
    elImg.style.transform = "translate(" + tx.toFixed(1) + "px," + ty.toFixed(1) + "px) scale(" + scale.toFixed(3) + ")";
    elZoom.classList.add("on");
  }

  function renderState(next) {
    state = next;
    if (state.viewport && state.viewport.width > 0 && state.viewport.height > 0) {
      deviceW = state.viewport.width;
      deviceH = state.viewport.height;
    }
    elUrl.textContent = state.url || state.domain || "about:blank";
    elUrl.title = state.url || "";
    elReason.textContent = state.reason || "Remote handoff";
    elPill.textContent = state.status;
    elPill.className = "pill " + state.status;
    updateTtl();

    const active = state.status === "active";
    elDone.disabled = !active;
    elCancel.disabled = !active;

    if (state.captcha_rect) {
      elZoom.classList.remove("hidden");
      if (zoomed) applyZoomTransform();
    } else {
      elZoom.classList.add("hidden");
      if (zoomed) {
        zoomed = false;
        applyZoomTransform();
      }
    }

    if (!active) {
      elOverlayTitle.textContent =
        state.status === "done" ? "Handoff Complete" :
        state.status === "cancelled" ? "Handoff Cancelled" : "Handoff Expired";
      elOverlayMsg.textContent = "Control has been returned to the agent. You may close this view.";
      elOverlay.classList.add("show");
      elConn.textContent = "closed";
    } else if (!hasFrame) {
      elOverlayTitle.textContent = "Connecting...";
      elOverlayMsg.textContent = "Waiting for live browser frame.";
      elOverlay.classList.add("show");
    }
  }

  function mapClientPoint(clientX, clientY) {
    const rect = elBox.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    let rx = clientX - rect.left;
    let ry = clientY - rect.top;
    if (zoomView) {
      rx = (rx - zoomView.tx) / zoomView.scale;
      ry = (ry - zoomView.ty) / zoomView.scale;
    }
    const nx = Math.max(0, Math.min(1, rx / rect.width));
    const ny = Math.max(0, Math.min(1, ry / rect.height));
    return {
      x: Math.round(nx * deviceW),
      y: Math.round(ny * deviceH),
    };
  }

  function showTapFeedback(clientX, clientY) {
    const dot = document.createElement("div");
    dot.className = "click-dot";
    dot.style.left = clientX + "px";
    dot.style.top = clientY + "px";
    document.body.appendChild(dot);
    setTimeout(() => dot.remove(), 350);
  }

  async function sendInput(payload) {
    if (!state || state.status !== "active") return;
    try {
      await fetch(basePath + "/input", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
        body: JSON.stringify(payload),
      });
    } catch {}
  }

  async function completeHandoff(status) {
    if (!state || state.status !== "active") return;
    elDone.disabled = true;
    elCancel.disabled = true;
    try {
      const resp = await fetch(basePath + "/complete", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
        body: JSON.stringify({ status }),
      });
      if (resp.ok) {
        renderState(await resp.json());
      }
    } catch {}
  }

  // Pointer interaction: supports single clicks, double clicks, and drags (slider CAPTCHAs)
  let dragState = null;
  let lastMoveSent = 0;

  elStage.addEventListener("pointerdown", (e) => {
    if (!state || state.status !== "active" || !hasFrame) return;
    if (e.button > 2) return;
    const pt = mapClientPoint(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    elStage.focus({ preventScroll: true });
    try { elStage.setPointerCapture(e.pointerId); } catch {}
    const button = e.button === 2 ? "right" : e.button === 1 ? "middle" : "left";
    dragState = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPt: pt,
      button,
      dragging: false,
    };
  });

  elStage.addEventListener("pointermove", (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const pt = mapClientPoint(e.clientX, e.clientY);
    if (!pt) return;
    const dx = e.clientX - dragState.startClientX;
    const dy = e.clientY - dragState.startClientY;
    if (!dragState.dragging && (dx * dx + dy * dy) >= 36) {
      dragState.dragging = true;
      void sendInput({
        events: [
          { type: "mousemove", x: dragState.startPt.x, y: dragState.startPt.y },
          { type: "mousedown", x: dragState.startPt.x, y: dragState.startPt.y, button: dragState.button },
          { type: "mousemove", x: pt.x, y: pt.y, button: dragState.button },
        ],
      });
      lastMoveSent = performance.now();
      return;
    }
    if (dragState.dragging) {
      const now = performance.now();
      if (now - lastMoveSent >= 32) {
        lastMoveSent = now;
        void sendInput({ event: { type: "mousemove", x: pt.x, y: pt.y, button: dragState.button } });
      }
    }
  });

  function finishPointer(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const cur = dragState;
    dragState = null;
    const pt = mapClientPoint(e.clientX, e.clientY) || cur.startPt;
    if (cur.dragging) {
      void sendInput({ event: { type: "mouseup", x: pt.x, y: pt.y, button: cur.button } });
    } else {
      showTapFeedback(e.clientX, e.clientY);
      void sendInput({ event: { type: "click", x: pt.x, y: pt.y, button: cur.button, clickCount: 1 } });
    }
  }
  elStage.addEventListener("pointerup", finishPointer);
  elStage.addEventListener("pointercancel", finishPointer);
  elStage.addEventListener("contextmenu", (e) => e.preventDefault());

  elStage.addEventListener("wheel", (e) => {
    if (!state || state.status !== "active" || !hasFrame) return;
    const pt = mapClientPoint(e.clientX, e.clientY) || { x: Math.round(deviceW / 2), y: Math.round(deviceH / 2) };
    e.preventDefault();
    void sendInput({ event: { type: "wheel", x: pt.x, y: pt.y, deltaX: e.deltaX, deltaY: e.deltaY } });
  }, { passive: false });

  // Desktop keyboard capture when stage is focused
  elStage.addEventListener("keydown", (e) => {
    if (!state || state.status !== "active") return;
    if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return;
    e.preventDefault();
    const mods = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
    if (e.key.length === 1 && (mods === 0 || mods === 8)) {
      void sendInput({ event: { type: "text", text: e.key } });
    } else {
      void sendInput({ event: { type: "key", key: e.key, code: e.code, modifiers: mods } });
    }
  });

  // Mobile/text input bar (never logs text)
  function submitTextBar() {
    const val = elInput.value;
    if (!val) return;
    elInput.value = "";
    void sendInput({ event: { type: "text", text: val } });
  }
  elSend.addEventListener("click", submitTextBar);
  elInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (elInput.value) {
        submitTextBar();
      } else {
        void sendInput({ event: { type: "key", key: "Enter" } });
      }
    }
  });
  elMask.addEventListener("click", () => {
    const masked = elInput.type === "password";
    elInput.type = masked ? "text" : "password";
    elMask.textContent = masked ? "Hide" : "Show";
  });

  document.querySelectorAll("[data-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.getAttribute("data-key");
      if (k) void sendInput({ event: { type: "key", key: k } });
    });
  });

  document.getElementById("btn-scroll-up").addEventListener("click", () => {
    void sendInput({ event: { type: "wheel", x: Math.round(deviceW / 2), y: Math.round(deviceH / 2), deltaX: 0, deltaY: -360 } });
  });
  document.getElementById("btn-scroll-down").addEventListener("click", () => {
    void sendInput({ event: { type: "wheel", x: Math.round(deviceW / 2), y: Math.round(deviceH / 2), deltaX: 0, deltaY: 360 } });
  });
  document.getElementById("btn-back").addEventListener("click", () => void sendInput({ event: { type: "back" } }));
  document.getElementById("btn-fwd").addEventListener("click", () => void sendInput({ event: { type: "forward" } }));
  document.getElementById("btn-reload").addEventListener("click", () => void sendInput({ event: { type: "reload" } }));
  elZoom.addEventListener("click", () => {
    zoomed = !zoomed;
    applyZoomTransform();
  });
  elDone.addEventListener("click", () => void completeHandoff("done"));
  elCancel.addEventListener("click", () => void completeHandoff("cancelled"));
  window.addEventListener("resize", () => { if (zoomed) applyZoomTransform(); });

  // SSE stream reader via fetch (supports Authorization: Bearer header cleanly)
  async function connectStream() {
    if (streamAbort) streamAbort.abort();
    streamAbort = new AbortController();
    elConn.textContent = "connecting...";

    try {
      const resp = await fetch(basePath + "/stream", {
        method: "GET",
        headers: Object.assign({ Accept: "text/event-stream" }, authHeaders()),
        signal: streamAbort.signal,
      });
      if (!resp.ok || !resp.body) {
        elConn.textContent = "HTTP " + resp.status;
        if (resp.status === 401 || resp.status === 404) return;
        throw new Error("Stream HTTP " + resp.status);
      }

      elConn.textContent = "live";
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\\r\\n/g, "\\n");
        let sep;
        while ((sep = buffer.indexOf("\\n\\n")) !== -1) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          handleSseBlock(block);
        }
      }
    } catch (err) {
      if (streamAbort && streamAbort.signal.aborted) return;
      elConn.textContent = "reconnecting...";
    }

    if (state && state.status === "active") {
      setTimeout(() => void connectStream(), 1200);
    }
  }

  function handleSseBlock(block) {
    let eventName = "message";
    const dataLines = [];
    for (const rawLine of block.split(/\\r?\\n/)) {
      if (!rawLine || rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("event:")) {
        eventName = rawLine.slice(6).trim();
      } else if (rawLine.startsWith("data:")) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    let parsed;
    try {
      parsed = JSON.parse(dataLines.join("\\n"));
    } catch {
      return;
    }

    if (eventName === "state") {
      renderState(parsed);
    } else if (eventName === "frame" && parsed && parsed.b64) {
      if (parsed.device_width > 0 && parsed.device_height > 0) {
        deviceW = parsed.device_width;
        deviceH = parsed.device_height;
      }
      elImg.src = "data:image/jpeg;base64," + parsed.b64;
      if (!hasFrame) {
        hasFrame = true;
        if (state && state.status === "active") elOverlay.classList.remove("show");
        if (zoomed) applyZoomTransform();
      }
    }
  }

  renderState(initialState);
  void connectStream();
})();
</script>
</body>
</html>`}init_actions();var CORE_MCP_TOOLS=[{name:"browser_act",description:"Batch 1..N steps in 1 turn; returns inline +/-/~ diff or XHR JSON. target='@eN'|'@fNeM'|{role,name,placeholder,text,css,label}. Step params: goto(url), click(target), click_xy(x,y), dblclick(target), dblclick_xy(x,y), drag(from,to), type(target,text,clear?,submit?), type_secret(target,secret_file,submit?), press(key), select(target,value|label), hover(target), scroll(direction,pages?), upload(target,files) for file inputs or Browse buttons across frames, wait(text|url_contains|selector|ms), wait_net(url_pattern), wait_download(filename_pattern?), capture_net(url_pattern,pick?), extract(mode|selector), eval(js), back|forward|reload, screenshot(annotate?).",inputSchema:{type:"object",required:["steps"],properties:{tab_id:{type:"string"},mode:{type:"string",enum:["gui","headless"]},steps:{type:"array",minItems:1,items:{type:"object",required:["op"],additionalProperties:!0}},capture_net:{type:"object",required:["url_pattern"],properties:{url_pattern:{type:"string"},pick:{type:"string"},max_items:{type:"number"}}},on_dialog:{type:"object",properties:{action:{type:"string",enum:["accept","dismiss"]},prompt_text:{type:"string"}}},return:{type:"string",enum:["diff","digest","net","net+diff","none"]},settle_ms:{type:"number"},max_chars:{type:"number"}}}},{name:"browser_inspect",description:"Inline inspect: @eN and child-frame @fNeM digest, find(query), extract(text|markdown|table|links|webmcp), or screenshot(annotate=true).",inputSchema:{type:"object",properties:{tab_id:{type:"string"},view:{type:"string",enum:["digest","find","text","markdown","table","links","webmcp","screenshot"]},scope:{type:"string"},query:{type:"string"},annotate:{type:"boolean"},max_chars:{type:"number"},save_to:{type:"string"}}}},{name:"browser_net",description:"Inspect/project(pick) captured XHR/fetch JSON or set block_assets(none|media|strict).",inputSchema:{type:"object",required:["action"],properties:{tab_id:{type:"string"},action:{type:"string",enum:["list","get","clear","block_assets"]},url_pattern:{type:"string"},index:{type:"number"},pick:{type:"string"},block_assets:{type:"string",enum:["none","media","strict"]},max_chars:{type:"number"},save_to:{type:"string"}}}},{name:"browser_tabs",description:"List, open, focus, close tabs, or fanout parallel multi-URL scrapes.",inputSchema:{type:"object",required:["action"],properties:{action:{type:"string",enum:["list","open","focus","close","fanout"]},tab_id:{type:"string"},url:{type:"string"},urls:{type:"array",items:{type:"string"}},extract:{type:"string",enum:["digest","text","markdown","table","links"]},capture_net:{type:"object"},block_assets:{type:"string",enum:["none","media","strict"]},concurrency:{type:"number"}}}},{name:"browser_session",description:"Browser lifecycle: status, wake, sleep(Browser.close), handoff_gui, handoff_remote(remote interactive human handoff), cookies(redacted), diagnostics.",inputSchema:{type:"object",required:["action"],properties:{action:{type:"string",enum:["status","wake","sleep","handoff_gui","handoff_remote","cookies","diagnostics"]},mode:{type:"string",enum:["gui","headless"]},idle_timeout_sec:{type:"number"},domain:{type:"string"},tab_id:{type:"string"},reason:{type:"string"},timeout_sec:{type:"number"},wait_sec:{type:"number"}}}}],FETCH_MCP_TOOL={name:"browser_fetch",description:"Tier-0 zero-browser HTTP fetch with profile cookies + CSRF adapters, JSON pick, and optional escalate=true browser fallback.",inputSchema:{type:"object",required:["url"],properties:{url:{type:"string"},method:{type:"string",enum:["GET","POST","PUT","PATCH","DELETE"]},headers:{type:"object"},body:{},use_cookies:{type:"boolean"},format:{type:"string",enum:["auto","json","markdown","text","raw"]},pick:{type:"string"},escalate:{type:"boolean"},max_chars:{type:"number"}}}};function getMcpTools(enableFetch=!1){return enableFetch?[...CORE_MCP_TOOLS,FETCH_MCP_TOOL]:CORE_MCP_TOOLS}async function dispatchToolCall(lifecycle,name,args,mcpSessionId){switch(lifecycle.touchActivity(),name){case"browser_act":return executeAct(lifecycle,args,mcpSessionId);case"browser_inspect":return executeInspect(lifecycle,args,mcpSessionId);case"browser_net":return executeNet(lifecycle,args,mcpSessionId);case"browser_tabs":return executeTabs(lifecycle,args,mcpSessionId);case"browser_session":return executeSession(lifecycle,args,mcpSessionId);case"browser_fetch":{await Promise.resolve().then(() => init_fetch());return executeFetch(lifecycle,args,mcpSessionId)}default:return{text:`Unknown tool: ${name}`,isError:!0}}}function toMcpToolResponse(res){let content=[{type:"text",text:res.text}];if(res.image)content.push({type:"image",data:res.image.dataBase64,mimeType:res.image.mimeType});return res.isError?{content,isError:!0}:{content}}var PACKAGE_VERSION="0.1.0",SUPPORTED_PROTOCOL_VERSIONS=["2025-06-18","2025-03-26","2024-11-05"];function verifyTokenValue(presented,expectedToken){if(!expectedToken||expectedToken.length===0)return!1;if(!presented)return!1;let trimmed=presented.trim();if(!trimmed)return!1;let a=createHash3("sha256").update(trimmed).digest(),b=createHash3("sha256").update(expectedToken).digest();return timingSafeEqual(a,b)}function verifyBearerToken(authHeader,expectedToken){if(!expectedToken||expectedToken.length===0)return!1;if(!authHeader)return!1;let match=authHeader.match(/^Bearer\s+(.+)$/i);if(!match?.[1])return!1;return verifyTokenValue(match[1],expectedToken)}function isOriginAllowed(origin,allowRemote=!1){if(!origin)return!0;if(allowRemote)return!0;try{let parsed=new URL(origin);return isLoopbackHost(parsed.hostname)}catch{return!1}}class McpJsonRpcRouter{lifecycle;sessions=new Map;static MAX_SESSIONS=500;static SESSION_TTL_MS=3600000;constructor(lifecycle){this.lifecycle=lifecycle}get activeSessionCount(){return this.sessions.size}hasSession(sessionId){return this.sessions.has(sessionId)}evictStaleSessions(now=Date.now()){for(let[sid,meta]of this.sessions)if(now-meta.lastSeenAt>McpJsonRpcRouter.SESSION_TTL_MS)this.sessions.delete(sid),this.lifecycle.releaseMcpSession(sid).catch(()=>{});while(this.sessions.size>=McpJsonRpcRouter.MAX_SESSIONS){let oldest=this.sessions.keys().next().value;if(!oldest)break;this.sessions.delete(oldest),this.lifecycle.releaseMcpSession(oldest).catch(()=>{})}}async deleteSession(sessionId){this.sessions.delete(sessionId),await this.lifecycle.releaseMcpSession(sessionId)}async handleRpcMessage(msg,incomingSessionId){let id=msg.id??null,isNotification=msg.id===void 0;if(!msg||typeof msg.method!=="string")return{response:isNotification?null:{jsonrpc:"2.0",id,error:{code:-32600,message:"Invalid Request"}}};let sessionId=incomingSessionId;if(sessionId&&this.sessions.has(sessionId))this.sessions.get(sessionId).lastSeenAt=Date.now();switch(msg.method){case"initialize":{this.evictStaleSessions();let requestedVer=String(msg.params?.protocolVersion??""),protocolVersion=SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVer)?requestedVer:"2025-03-26";return sessionId=randomUUID(),this.sessions.set(sessionId,{createdAt:Date.now(),lastSeenAt:Date.now()}),{sessionId,response:{jsonrpc:"2.0",id,result:{protocolVersion,capabilities:{tools:{listChanged:!1}},serverInfo:{name:"rawcdp",version:PACKAGE_VERSION}}}}}case"notifications/initialized":case"notifications/cancelled":return{response:null,sessionId};case"ping":return{response:{jsonrpc:"2.0",id,result:{}},sessionId};case"tools/list":return{response:{jsonrpc:"2.0",id,result:{tools:getMcpTools(this.lifecycle.config.enableFetchTool)}},sessionId};case"resources/list":return{response:{jsonrpc:"2.0",id,result:{resources:[]}},sessionId};case"prompts/list":return{response:{jsonrpc:"2.0",id,result:{prompts:[]}},sessionId};case"tools/call":{let params=msg.params??{},toolName=String(params.name??""),toolArgs=params.arguments??{};if(!toolName)return{response:{jsonrpc:"2.0",id,error:{code:-32602,message:"tools/call requires params.name"}},sessionId};try{let result=await dispatchToolCall(this.lifecycle,toolName,toolArgs,sessionId);return{response:{jsonrpc:"2.0",id,result:toMcpToolResponse(result)},sessionId}}catch(err){return{response:{jsonrpc:"2.0",id,result:toMcpToolResponse({text:`ERROR: ${err instanceof Error?err.message:String(err)}`,isError:!0})},sessionId}}}default:if(isNotification)return{response:null,sessionId};return{response:{jsonrpc:"2.0",id,error:{code:-32601,message:`Method not found: ${msg.method}`}},sessionId}}}}var MAX_BODY_BYTES2=8388608,HANDOFF_ROUTE_RE=/^\/handoff\/([^/]+)(?:\/(stream|input|complete|view))?$/;function jsonResp(body,status=200,extraHeaders={}){return new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json",...extraHeaders}})}async function startHttpDaemonServer(lifecycle,opts={}){let{host,port,allowRemote}=lifecycle.config,ssePingIntervalMs=opts.ssePingIntervalMs??15000,token=lifecycle.config.token||randomBytes3(32).toString("hex");lifecycle.config.token=token;let router=new McpJsonRpcRouter(lifecycle);async function handleWebRequest(req){let url=new URL(req.url),pathname=url.pathname;if(!isOriginAllowed(req.headers.get("origin"),allowRemote))return jsonResp({error:"Forbidden origin"},403);if(pathname==="/health"&&req.method==="GET")return jsonResp({ok:!0,service:"rawcdp",version:PACKAGE_VERSION,running:lifecycle.isRunning});let handoffMatch=HANDOFF_ROUTE_RE.exec(pathname),isHandoffViewerGet=Boolean(handoffMatch&&handoffMatch[2]==="view"&&req.method==="GET"),bearerOk=verifyBearerToken(req.headers.get("authorization"),token),queryTokenOk=isHandoffViewerGet&&verifyTokenValue(url.searchParams.get("token"),token);if(!bearerOk&&!queryTokenOk)return jsonResp({error:"Unauthorized"},401,{"www-authenticate":'Bearer realm="rawcdp"'});if(pathname==="/handoff"){if(req.method==="GET"){let includeAll=url.searchParams.get("all")==="1"||url.searchParams.get("all")==="true";return jsonResp({sessions:lifecycle.handoff.list(includeAll)},200)}if(req.method==="POST"){let rawText=await req.text();if(Buffer.byteLength(rawText,"utf8")>MAX_BODY_BYTES2)return jsonResp({error:"Payload too large"},413);let body={};if(rawText.trim().length>0)try{let parsed=JSON.parse(rawText);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return jsonResp({error:"Request body must be a JSON object"},400);body=parsed}catch{return jsonResp({error:"Invalid JSON body"},400)}try{let summary=await lifecycle.handoff.start({tabId:typeof body.tab_id==="string"?body.tab_id:void 0,reason:typeof body.reason==="string"?body.reason:void 0,timeoutSec:typeof body.timeout_sec==="number"?body.timeout_sec:void 0,quality:typeof body.quality==="number"?body.quality:void 0,maxWidth:typeof body.max_width==="number"?body.max_width:void 0});return jsonResp(summary,201)}catch(err){if(err instanceof HandoffError)return jsonResp({error:err.message},err.statusCode);return jsonResp({error:err instanceof Error?err.message:String(err)},500)}}return new Response("Method Not Allowed",{status:405,headers:{allow:"GET, POST"}})}if(handoffMatch){let id;try{id=decodeURIComponent(handoffMatch[1])}catch{return jsonResp({error:"Invalid handoff session id"},400)}let sub=handoffMatch[2];if(!sub){if(req.method!=="GET")return new Response("Method Not Allowed",{status:405,headers:{allow:"GET"}});let summary=lifecycle.handoff.get(id);if(!summary)return jsonResp({error:"Handoff session not found"},404);return jsonResp(summary,200)}if(sub==="view"){if(req.method!=="GET")return new Response("Method Not Allowed",{status:405,headers:{allow:"GET"}});let summary=lifecycle.handoff.get(id);if(!summary)return jsonResp({error:"Handoff session not found"},404);return new Response(renderHandoffViewerHtml(summary),{status:200,headers:{"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'"}})}if(sub==="stream"){if(req.method!=="GET")return new Response("Method Not Allowed",{status:405,headers:{allow:"GET"}});if(!lifecycle.handoff.get(id))return jsonResp({error:"Handoff session not found"},404);let encoder=new TextEncoder,closed=!1,unsubscribe,pingTimer,onAbort,cleanup=()=>{if(closed)return;if(closed=!0,pingTimer)clearInterval(pingTimer),pingTimer=void 0;if(unsubscribe)unsubscribe(),unsubscribe=void 0;if(onAbort&&req.signal)req.signal.removeEventListener("abort",onAbort),onAbort=void 0},stream=new ReadableStream({start(controller){let safeEnqueue=(chunk)=>{if(closed)return!1;try{return controller.enqueue(encoder.encode(chunk)),!0}catch{return cleanup(),!1}};if(onAbort=()=>{cleanup();try{controller.close()}catch{}},req.signal){if(req.signal.aborted){onAbort();return}req.signal.addEventListener("abort",onAbort,{once:!0})}try{unsubscribe=lifecycle.handoff.subscribe(id,{onState:(summary)=>{safeEnqueue(`event: state
data: ${JSON.stringify(summary)}

`)},onFrame:(frame)=>{safeEnqueue(`event: frame
data: ${JSON.stringify(frame)}

`)},onClose:()=>{cleanup();try{controller.close()}catch{}}})}catch{cleanup();try{controller.close()}catch{}return}if(!closed&&ssePingIntervalMs>0)pingTimer=setInterval(()=>{if(!safeEnqueue(`: ping

`))try{controller.close()}catch{}},ssePingIntervalMs),pingTimer.unref()},cancel(){cleanup()}});return new Response(stream,{status:200,headers:{"content-type":"text/event-stream","cache-control":"no-cache, no-transform","x-accel-buffering":"no",connection:"keep-alive"}})}if(sub==="input"){if(req.method!=="POST")return new Response("Method Not Allowed",{status:405,headers:{allow:"POST"}});let rawText=await req.text();if(Buffer.byteLength(rawText,"utf8")>MAX_BODY_BYTES2)return jsonResp({error:"Payload too large"},413);let body;try{let parsed=JSON.parse(rawText);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return jsonResp({error:"Request body must be a JSON object"},400);body=parsed}catch{return jsonResp({error:"Invalid JSON body"},400)}let events=[];if(body.event!==void 0)events.push(body.event);if(body.events!==void 0){if(!Array.isArray(body.events))return jsonResp({error:"events must be an array"},400);events.push(...body.events)}if(events.length===0)return jsonResp({error:"Missing event or events"},400);try{return await lifecycle.handoff.dispatchInput(id,events),jsonResp({ok:!0},200)}catch(err){if(err instanceof HandoffError)return jsonResp({error:err.message},err.statusCode);return jsonResp({error:"Input dispatch failed"},500)}}if(sub==="complete"){if(req.method!=="POST")return new Response("Method Not Allowed",{status:405,headers:{allow:"POST"}});let rawText=await req.text();if(Buffer.byteLength(rawText,"utf8")>MAX_BODY_BYTES2)return jsonResp({error:"Payload too large"},413);let body={};if(rawText.trim().length>0)try{let parsed=JSON.parse(rawText);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return jsonResp({error:"Request body must be a JSON object"},400);body=parsed}catch{return jsonResp({error:"Invalid JSON body"},400)}let statusRaw=body.status===void 0?"done":body.status;if(statusRaw!=="done"&&statusRaw!=="cancelled")return jsonResp({error:'status must be "done" or "cancelled"'},400);let note=typeof body.note==="string"?body.note:void 0;try{let summary=await lifecycle.handoff.complete(id,statusRaw,note);return jsonResp(summary,200)}catch(err){if(err instanceof HandoffError)return jsonResp({error:err.message},err.statusCode);return jsonResp({error:err instanceof Error?err.message:String(err)},500)}}}if(pathname==="/api/tool"&&req.method==="POST")try{let body=await req.json();if(!body.name)return new Response(JSON.stringify({error:"Missing tool name"}),{status:400,headers:{"content-type":"application/json"}});let res=await dispatchToolCall(lifecycle,body.name,body.arguments??{},body.sessionId);return new Response(JSON.stringify(res),{status:200,headers:{"content-type":"application/json"}})}catch(err){return new Response(JSON.stringify({text:`ERROR: ${err instanceof Error?err.message:String(err)}`,isError:!0}),{status:400,headers:{"content-type":"application/json"}})}if(pathname==="/mcp"){if(req.method==="DELETE"){let sid=req.headers.get("mcp-session-id");if(sid)await router.deleteSession(sid);return new Response(null,{status:204})}if(req.method==="GET")return new Response(JSON.stringify({error:"Use POST /mcp for Streamable HTTP JSON-RPC"}),{status:405,headers:{"content-type":"application/json",allow:"POST, DELETE"}});if(req.method!=="POST")return new Response("Method Not Allowed",{status:405,headers:{allow:"POST, DELETE"}});let rawText=await req.text();if(Buffer.byteLength(rawText,"utf8")>MAX_BODY_BYTES2)return new Response(JSON.stringify({error:"Payload too large"}),{status:413,headers:{"content-type":"application/json"}});let parsed;try{parsed=JSON.parse(rawText)}catch{return new Response(JSON.stringify({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}}),{status:400,headers:{"content-type":"application/json"}})}let incomingSid=req.headers.get("mcp-session-id")??void 0;if(Array.isArray(parsed)){let responses=[],outSid=incomingSid;for(let item of parsed){let r=await router.handleRpcMessage(item,outSid);if(r.sessionId)outSid=r.sessionId;if(r.response)responses.push(r.response)}if(responses.length===0)return new Response(null,{status:202});let headers={"content-type":"application/json"};if(outSid)headers["mcp-session-id"]=outSid;return new Response(JSON.stringify(responses),{status:200,headers})}let r=await router.handleRpcMessage(parsed,incomingSid);if(!r.response){let headers={};if(r.sessionId)headers["mcp-session-id"]=r.sessionId;return new Response(null,{status:202,headers})}let headers={"content-type":"application/json"};if(r.sessionId)headers["mcp-session-id"]=r.sessionId;return new Response(JSON.stringify(r.response),{status:200,headers})}return new Response(JSON.stringify({error:"Not Found"}),{status:404,headers:{"content-type":"application/json"}})}if(typeof Bun<"u"&&typeof Bun.serve==="function"){let server=Bun.serve({hostname:host,port,idleTimeout:255,fetch:handleWebRequest}),boundPort=server.port??port;return{host,port:boundPort,url:`http://${host}:${boundPort}`,stop:async()=>{server.stop(!0)}}}let nodeSrv=createNodeHttpServer(async(req,res)=>{let ac=new AbortController,onClose=()=>{if(!res.writableEnded)ac.abort()};req.on("close",onClose),res.on("close",onClose);try{let chunks=[],total=0;if(req.method!=="GET"&&req.method!=="HEAD")for await(let chunk of req){let b=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);if(total+=b.length,total>MAX_BODY_BYTES2){res.writeHead(413,{"content-type":"application/json"}),res.end(JSON.stringify({error:"Payload too large"}));return}chunks.push(b)}let fullUrl=`http://${req.headers.host||`${host}:${port}`}${req.url||"/"}`,headers=new Headers;for(let[k,v]of Object.entries(req.headers))if(Array.isArray(v))headers.set(k,v.join(", "));else if(v!==void 0)headers.set(k,v);let webReq=new Request(fullUrl,{method:req.method,headers,body:req.method==="GET"||req.method==="HEAD"?void 0:Buffer.concat(chunks),signal:ac.signal}),webResp=await handleWebRequest(webReq),respHeaders={};if(webResp.headers.forEach((v,k)=>{respHeaders[k]=v}),res.writeHead(webResp.status,respHeaders),Boolean(webResp.body)&&(respHeaders["content-type"]?.includes("text/event-stream")??!1)&&webResp.body){res.flushHeaders();let reader=webResp.body.getReader();try{while(!0){let{done,value}=await reader.read();if(done)break;if(res.destroyed||res.writableEnded){await reader.cancel().catch(()=>{});break}res.write(value)}}catch{}finally{if(reader.releaseLock(),!res.writableEnded)res.end()}}else if(webResp.body){let buf=Buffer.from(await webResp.arrayBuffer());if(!res.writableEnded)res.end(buf)}else if(!res.writableEnded)res.end()}catch{if(!res.headersSent)res.writeHead(500),res.end("Internal Server Error");else if(!res.writableEnded)res.end()}finally{req.off("close",onClose),res.off("close",onClose)}});nodeSrv.requestTimeout=0,await new Promise((resolve,reject)=>{nodeSrv.once("error",reject),nodeSrv.listen(port,host,()=>resolve())});let addr=nodeSrv.address(),boundPort=typeof addr==="object"&&addr?addr.port:port;return{host,port:boundPort,url:`http://${host}:${boundPort}`,stop:()=>new Promise((resolve)=>{nodeSrv.close(()=>resolve())})}}import{spawn as spawn2}from"node:child_process";import{createInterface}from"node:readline";async function isDaemonReachable(host,port,timeoutMs=200){let ac=new AbortController,timer=setTimeout(()=>ac.abort(),timeoutMs);try{let res=await fetch(`http://${host}:${port}/health`,{signal:ac.signal});if(!res.ok)return!1;let data=await res.json();return data.ok===!0&&(data.service==="rawcdp"||data.service==="helium-pilot")}catch{return!1}finally{clearTimeout(timer)}}async function ensureLocalDaemon(config){if(await isDaemonReachable(config.host,config.port,180))return!0;if(!config.autoDaemon)return!1;let entryScript=process.argv[1];if(!entryScript)return!1;let daemonArgs=[entryScript,"daemon","--host",config.host,"--port",String(config.port),"--mode",config.mode,"--transport",config.transport,"--idle-timeout",String(config.idleTimeoutSec),"--max-tabs",String(config.maxTabs),"--user-data-dir",config.userDataDir,"--browser",config.browser,"--download-dir",config.downloadDir,"--token-file",config.tokenFile];if(config.cdpUrl)daemonArgs.push("--cdp-url",config.cdpUrl);if(config.enableFetchTool)daemonArgs.push("--enable-fetch");if(config.disableHeliumNoise)daemonArgs.push("--disable-helium-noise");try{spawn2(process.execPath,daemonArgs,{detached:!0,stdio:"ignore",env:process.env}).unref()}catch{return!1}let deadline=Date.now()+4000;while(Date.now()<deadline){if(await isDaemonReachable(config.host,config.port,150))return!0;await new Promise((r)=>setTimeout(r,60))}return!1}async function runStdioMcp(config,opts={}){if(!opts.standalone&&await ensureLocalDaemon(config)){await runForwardingStdioShim(config);return}await runEmbeddedStdioServer(config)}async function runForwardingStdioShim(config){let mcpUrl=`http://${config.host}:${config.port}/mcp`,token=readExistingToken(config.tokenFile,config.token)??"",mcpSessionId,initPromise=null,rl=createInterface({input:process.stdin,crlfDelay:1/0}),forwardLine=async(line)=>{let trimmed=line.trim();if(!trimmed)return;let msg;try{msg=JSON.parse(trimmed)}catch{process.stdout.write(`${JSON.stringify({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}})}
`);return}let isInit=!Array.isArray(msg)&&msg.method==="initialize";if(!isInit&&initPromise)await initPromise;let doSend=async()=>{if(!token)token=readExistingToken(config.tokenFile,config.token)??"";let headers={"content-type":"application/json",accept:"application/json, text/event-stream"};if(token)headers.authorization=`Bearer ${token}`;if(mcpSessionId)headers["mcp-session-id"]=mcpSessionId;try{let resp=await fetch(mcpUrl,{method:"POST",headers,body:trimmed}),newSid=resp.headers.get("mcp-session-id");if(newSid)mcpSessionId=newSid;if(resp.status===202||resp.status===204)return;let body=await resp.text();if(body.trim())process.stdout.write(`${body.trim()}
`)}catch(err){if(!Array.isArray(msg)&&msg.id!==void 0)process.stdout.write(`${JSON.stringify({jsonrpc:"2.0",id:msg.id,error:{code:-32001,message:`Failed to forward to local rawcdp daemon at ${mcpUrl}: ${err instanceof Error?err.message:String(err)}`}})}
`)}};if(isInit)initPromise=doSend(),await initPromise,initPromise=null;else await doSend()},inFlight=new Set;rl.on("line",(line)=>{let task=forwardLine(line).catch(()=>{}).finally(()=>inFlight.delete(task));inFlight.add(task)});let cleanup=async()=>{if(await Promise.allSettled([...inFlight]),mcpSessionId){let headers={"mcp-session-id":mcpSessionId};if(token)headers.authorization=`Bearer ${token}`;await fetch(mcpUrl,{method:"DELETE",headers}).catch(()=>{}),mcpSessionId=void 0}};await new Promise((resolve)=>{rl.once("close",resolve),process.once("SIGINT",resolve),process.once("SIGTERM",resolve)}),await cleanup()}async function runEmbeddedStdioServer(config){let lifecycle=new BrowserLifecycle(config),router=new McpJsonRpcRouter(lifecycle),sessionId,rl=createInterface({input:process.stdin,crlfDelay:1/0}),chain=Promise.resolve(),processLine=async(line)=>{let trimmed=line.trim();if(!trimmed)return;let parsed;try{parsed=JSON.parse(trimmed)}catch{process.stdout.write(`${JSON.stringify({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}})}
`);return}if(Array.isArray(parsed)){let responses=[];for(let item of parsed){let r=await router.handleRpcMessage(item,sessionId);if(r.sessionId)sessionId=r.sessionId;if(r.response)responses.push(r.response)}if(responses.length>0)process.stdout.write(`${JSON.stringify(responses)}
`);return}let r=await router.handleRpcMessage(parsed,sessionId);if(r.sessionId)sessionId=r.sessionId;if(r.response)process.stdout.write(`${JSON.stringify(r.response)}
`)};rl.on("line",(line)=>{chain=chain.then(()=>processLine(line)).catch(()=>{})}),await new Promise((resolve)=>{rl.once("close",resolve),process.once("SIGINT",resolve),process.once("SIGTERM",resolve)}),await chain.catch(()=>{}),await lifecycle.shutdown()}function parseCliArgs(argv){let flags={},positionals=[];for(let i=0;i<argv.length;i++){let tok=argv[i];if(tok==="--"){positionals.push(...argv.slice(i+1));break}if(tok.startsWith("--")){let eq=tok.indexOf("=");if(eq!==-1)flags[tok.slice(2,eq)]=tok.slice(eq+1);else if(tok.startsWith("--no-"))flags[tok.slice(5)]=!1;else{let key=tok.slice(2),next=argv[i+1];if(next!==void 0&&!next.startsWith("-"))flags[key]=next,i++;else flags[key]=!0}}else if(tok==="-h")flags.help=!0;else if(tok==="-v"||tok==="-V")flags.version=!0;else positionals.push(tok)}return{command:positionals[0]??"",positionals:positionals.slice(1),flags}}function strFlag(flags,name){let v=flags[name];return typeof v==="string"?v:void 0}function numFlag(flags,name){let v=strFlag(flags,name);if(v===void 0)return;let n=Number.parseInt(v,10);return Number.isFinite(n)?n:void 0}function boolFlag(flags,name){let v=flags[name];if(typeof v==="boolean")return v;if(typeof v==="string")return v==="true"||v==="1";return}function configOverridesFromFlags(flags){let ov={},host=strFlag(flags,"host");if(host)ov.host=host;let port=numFlag(flags,"port");if(port!==void 0)ov.port=port;let allowRemote=boolFlag(flags,"allow-remote");if(allowRemote!==void 0)ov.allowRemote=allowRemote;let token=strFlag(flags,"token");if(token)ov.token=token;let tokenFile=strFlag(flags,"token-file");if(tokenFile)ov.tokenFile=tokenFile;let browser=strFlag(flags,"browser");if(browser)ov.browser=browser;let userDataDir=strFlag(flags,"user-data-dir");if(userDataDir)ov.userDataDir=userDataDir;let cdpUrl=strFlag(flags,"cdp-url");if(cdpUrl)ov.cdpUrl=cdpUrl;let attachPort=numFlag(flags,"attach-port");if(attachPort!==void 0)ov.attachPort=attachPort;let mode=strFlag(flags,"mode");if(mode==="gui"||mode==="headless")ov.mode=mode;let transport=strFlag(flags,"transport");if(transport==="pipe"||transport==="ws")ov.transport=transport;let wsPort=numFlag(flags,"ws-port");if(wsPort!==void 0)ov.wsPort=wsPort;let idleTimeout=numFlag(flags,"idle-timeout");if(idleTimeout!==void 0)ov.idleTimeoutSec=idleTimeout;let maxTabs=numFlag(flags,"max-tabs");if(maxTabs!==void 0)ov.maxTabs=maxTabs;let downloadDir=strFlag(flags,"download-dir");if(downloadDir)ov.downloadDir=downloadDir;let disableNoise=boolFlag(flags,"disable-helium-noise");if(disableNoise!==void 0)ov.disableHeliumNoise=disableNoise;let enableFetch=boolFlag(flags,"enable-fetch");if(enableFetch!==void 0)ov.enableFetchTool=enableFetch;let autoDaemon=boolFlag(flags,"auto-daemon");if(autoDaemon!==void 0)ov.autoDaemon=autoDaemon;return ov}var HELP_TEXT=`rawcdp v${PACKAGE_VERSION}
Fast, stealth raw-CDP browser daemon, MCP server, and CLI (zero Playwright, zero Runtime.enable).

USAGE:
  rawcdp daemon [options]       Run shared Streamable HTTP MCP daemon (default 127.0.0.1:9223)
  rawcdp mcp [options]          Stdio MCP server (auto-forwards to shared daemon if running)
  rawcdp act '<steps-json>'     Execute compound multi-step browser actions
  rawcdp goto <url>             Shortcut: navigate & return compact digest
  rawcdp click <target>         Shortcut: click @eN or CSS/text target & return diff
  rawcdp type <target> <text>   Shortcut: type into target & return diff
  rawcdp inspect [options]      Inspect tab (--view digest|find|text|markdown|table|links|webmcp|screenshot)
  rawcdp net <list|get|clear|block>  Inspect captured XHR/fetch JSON or set --mode none|media|strict
  rawcdp tabs <list|open|focus|close|fanout>  Manage tabs or parallel multi-URL fanout
  rawcdp session <status|wake|sleep|handoff|handoff_remote|cookies|diagnostics>
  rawcdp handoff <start|list|complete>  Manage remote interactive browser handoff sessions
  rawcdp fetch <url> [--pick ...]  Tier-0 zero-browser HTTP fetch using profile cookies
  rawcdp doctor                 Inspect runtime, detected browsers, display & daemon health

GLOBAL OPTIONS:
  --port <port>               Daemon HTTP port (default: 9223, env: RAWCDP_PORT)
  --host <host>               Bind address (default: 127.0.0.1, env: RAWCDP_HOST)
  --token <token>             Bearer auth token (default: auto-generated in ~/.config/rawcdp/token)
  --browser <path|auto>       Browser executable path or "auto" (Helium > Chrome > Chromium > Brave > Edge)
  --user-data-dir <dir>       Chromium profile directory (env: RAWCDP_USER_DATA_DIR)
  --cdp-url <url>             Attach to an existing browser CDP URL (marks externally owned)
  --mode <gui|headless>       Browser launch mode (auto-selects gui if display present)
  --transport <pipe|ws>       CDP transport for managed launches (default: pipe / FD 3&4, zero TCP port)
  --idle-timeout <sec>        Auto-sleep Browser.close timeout in seconds (default: 180; 0 disables)
  --no-auto-daemon            Disable automatic daemon spawning for mcp/CLI commands
  --standalone                Run stdio MCP in-process without connecting to shared daemon
  --enable-fetch              Expose optional Tier-0 browser_fetch tool in MCP tools/list
  --disable-helium-noise      Pass --disable-features=HeliumNoise when launching Helium
`;function normalizeToolResult(raw){if(!raw||typeof raw!=="object")return{text:String(raw??"Empty response from daemon"),isError:!0};let obj=raw,text=typeof obj.text==="string"?obj.text:typeof obj.error==="string"?`ERROR: ${obj.error}`:JSON.stringify(obj),isError=obj.isError===!0||obj.is_error===!0||obj.ok===!1||typeof obj.error==="string"&&obj.error.length>0||/^ERROR(?:\s+\[step \d+\/\d+\])?:/.test(text),image=obj.image&&typeof obj.image==="object"?obj.image:void 0;return isError?{text,image,isError:!0}:{text,image}}async function callDaemonOrLocal(config,toolName,args,standalone=!1){if(!standalone){if(await ensureLocalDaemon(config)){let token=readExistingToken(config.tokenFile,config.token)??"",headers={"content-type":"application/json"};if(token)headers.authorization=`Bearer ${token}`;let resp=await fetch(`http://${config.host}:${config.port}/api/tool`,{method:"POST",headers,body:JSON.stringify({name:toolName,arguments:args})});if(!resp.ok){let errText=await resp.text();return{text:`Daemon HTTP ${resp.status}: ${errText}`,isError:!0}}let parsed;try{parsed=await resp.json()}catch{return{text:`Daemon returned invalid JSON (HTTP ${resp.status})`,isError:!0}}return normalizeToolResult(parsed)}}let lifecycle=new BrowserLifecycle(config);try{return normalizeToolResult(await dispatchToolCall(lifecycle,toolName,args))}finally{await lifecycle.shutdown()}}async function callDaemonHandoff(config,method,path,body){if(!await ensureLocalDaemon(config))return{text:`ERROR: Could not reach rawcdp daemon at http://${config.host}:${config.port}. Start it with "rawcdp daemon".`,isError:!0};let token=readExistingToken(config.tokenFile,config.token)??"",headers={};if(token)headers.authorization=`Bearer ${token}`;if(body!==void 0)headers["content-type"]="application/json";let resp=await fetch(`http://${config.host}:${config.port}${path}`,{method,headers,body:body!==void 0?JSON.stringify(body):void 0}),text=await resp.text();if(!resp.ok)return{text:`Daemon HTTP ${resp.status}: ${text}`,isError:!0};try{return{text:JSON.stringify(JSON.parse(text),null,2)}}catch{return{text}}}async function runDaemonCommand(config){let lifecycle=new BrowserLifecycle(config),server=await startHttpDaemonServer(lifecycle),detected=(()=>{try{return detectBrowser(config.browser)}catch{return null}})();process.stderr.write(`rawcdp v${PACKAGE_VERSION} daemon listening on ${server.url}/mcp
  browser:   ${detected?`${detected.name} (${detected.path})`:config.browser}
  mode:      ${config.mode} | transport: ${config.cdpUrl?`ws-attach (${config.cdpUrl})`:config.transport}
  profile:   ${config.userDataDir}
  idle-sleep:${config.idleTimeoutSec}s | max-tabs: ${config.maxTabs}
  token:     ${config.tokenFile} (loaded)
`);let exiting=!1,shutdown=async(signal)=>{if(exiting)return;exiting=!0,process.stderr.write(`
rawcdp shutting down (${signal})...
`),await server.stop().catch(()=>{}),await lifecycle.shutdown().catch(()=>{}),process.exit(0)};process.on("SIGINT",()=>void shutdown("SIGINT")),process.on("SIGTERM",()=>void shutdown("SIGTERM")),await new Promise(()=>{})}async function runDoctorCommand(config){let browsers=detectAllBrowsers(),daemonUp=await isDaemonReachable(config.host,config.port,250),tokenExists=existsSync7(config.tokenFile),runtimeName=typeof Bun<"u"?`Bun ${Bun.version}`:`Node ${process.version}`,report={version:PACKAGE_VERSION,runtime:runtimeName,platform:platform8(),display:{guiAvailable:hasGuiDisplay(),wayland:Boolean(process.env.WAYLAND_DISPLAY),x11:Boolean(process.env.DISPLAY),defaultMode:config.mode},browsersDetected:browsers,selectedBrowser:browsers[0]??null,daemon:{url:`http://${config.host}:${config.port}/mcp`,reachable:daemonUp,tokenFile:config.tokenFile,tokenPresent:tokenExists},defaults:{transport:config.transport,userDataDir:config.userDataDir,downloadDir:config.downloadDir,idleTimeoutSec:config.idleTimeoutSec,secretAllowlistDirs:config.secretDirs}};process.stdout.write(`${JSON.stringify(report,null,2)}
`)}async function runCli(argv){let parsed=parseCliArgs(argv);if(parsed.flags.version)return process.stdout.write(`${PACKAGE_VERSION}
`),0;let cmd=parsed.command||(!process.stdin.isTTY&&!parsed.flags.help?"mcp":"");if(parsed.flags.help||!cmd||cmd==="help")return process.stdout.write(HELP_TEXT),0;let overrides=configOverridesFromFlags(parsed.flags),standalone=Boolean(parsed.flags.standalone);if(cmd==="daemon"){let config=resolveConfig(overrides,!0);return await runDaemonCommand(config),0}if(cmd==="mcp"){let config=resolveConfig(overrides,!1);return await runStdioMcp(config,{standalone}),0}let config=resolveConfig(overrides,!1);if(cmd==="doctor")return await runDoctorCommand(config),0;let res;if(cmd==="act"){let raw=parsed.positionals[0];if(!raw)return process.stderr.write(`Usage: rawcdp act '<json steps array or act object>'
`),1;let obj;try{obj=JSON.parse(raw)}catch(err){return process.stderr.write(`Invalid JSON for act steps: ${err instanceof Error?err.message:String(err)}
`),1}if(!obj||typeof obj!=="object")return process.stderr.write(`act expects a JSON steps array or act object.
`),1;let args=Array.isArray(obj)?{steps:obj}:obj;if(strFlag(parsed.flags,"tab"))args.tab_id=strFlag(parsed.flags,"tab");if(strFlag(parsed.flags,"return"))args.return=strFlag(parsed.flags,"return");res=await callDaemonOrLocal(config,"browser_act",args,standalone)}else if(cmd==="goto"){let url=parsed.positionals[0];if(!url)return process.stderr.write(`Usage: rawcdp goto <url>
`),1;res=await callDaemonOrLocal(config,"browser_act",{tab_id:strFlag(parsed.flags,"tab"),steps:[{op:"goto",url}],return:strFlag(parsed.flags,"return")??"digest"},standalone)}else if(cmd==="click"){let target=parsed.positionals[0];if(!target)return process.stderr.write(`Usage: rawcdp click <@eN|selector>
`),1;res=await callDaemonOrLocal(config,"browser_act",{tab_id:strFlag(parsed.flags,"tab"),steps:[{op:"click",target}],return:strFlag(parsed.flags,"return")??"diff"},standalone)}else if(cmd==="type"){let target=parsed.positionals[0],text=parsed.positionals.slice(1).join(" ");if(!target||!text)return process.stderr.write(`Usage: rawcdp type <@eN|selector> <text> [--submit]
`),1;res=await callDaemonOrLocal(config,"browser_act",{tab_id:strFlag(parsed.flags,"tab"),steps:[{op:"type",target,text,submit:Boolean(parsed.flags.submit)}],return:strFlag(parsed.flags,"return")??"diff"},standalone)}else if(cmd==="inspect")res=await callDaemonOrLocal(config,"browser_inspect",{tab_id:strFlag(parsed.flags,"tab"),view:strFlag(parsed.flags,"view")??"digest",scope:strFlag(parsed.flags,"scope")??"auto",query:strFlag(parsed.flags,"query"),annotate:Boolean(parsed.flags.annotate),full_page:Boolean(parsed.flags["full-page"]),max_chars:numFlag(parsed.flags,"max-chars"),save_to:strFlag(parsed.flags,"save-to")},standalone);else if(cmd==="net"){let sub=parsed.positionals[0]??"list",action=sub==="block"?"block_assets":sub;res=await callDaemonOrLocal(config,"browser_net",{tab_id:strFlag(parsed.flags,"tab"),action,url_pattern:strFlag(parsed.flags,"url"),index:numFlag(parsed.flags,"index"),pick:strFlag(parsed.flags,"pick"),block_assets:strFlag(parsed.flags,"block-mode")??parsed.positionals[1],save_to:strFlag(parsed.flags,"save-to")},standalone)}else if(cmd==="tabs"){let sub=parsed.positionals[0]??"list",args={action:sub};if(sub==="open")args.url=parsed.positionals[1];if(sub==="focus"||sub==="close")args.tab_id=parsed.positionals[1];if(sub==="fanout")args.urls=parsed.positionals.slice(1),args.extract=strFlag(parsed.flags,"extract")??"text",args.block_assets=strFlag(parsed.flags,"block-assets"),args.concurrency=numFlag(parsed.flags,"concurrency");res=await callDaemonOrLocal(config,"browser_tabs",args,standalone)}else if(cmd==="session"){let sub=parsed.positionals[0]??"status";res=await callDaemonOrLocal(config,"browser_session",{action:sub==="handoff"?"handoff_gui":sub,mode:strFlag(parsed.flags,"mode"),domain:strFlag(parsed.flags,"domain"),tab_id:strFlag(parsed.flags,"tab"),idle_timeout_sec:numFlag(parsed.flags,"idle-timeout"),reason:strFlag(parsed.flags,"reason"),timeout_sec:numFlag(parsed.flags,"timeout"),wait_sec:numFlag(parsed.flags,"wait")},standalone)}else if(cmd==="handoff"){let sub=parsed.positionals[0]??"list";if(sub==="list"){let qs=parsed.flags.all?"?all=1":"";res=await callDaemonHandoff(config,"GET",`/handoff${qs}`)}else if(sub==="start"){let waitSec=numFlag(parsed.flags,"wait"),reason=strFlag(parsed.flags,"reason")??(parsed.positionals.slice(1).join(" ").trim()||void 0),timeoutSec=numFlag(parsed.flags,"timeout"),tabId=strFlag(parsed.flags,"tab");if(waitSec!==void 0)res=await callDaemonOrLocal(config,"browser_session",{action:"handoff_remote",tab_id:tabId,mode:strFlag(parsed.flags,"mode"),reason,timeout_sec:timeoutSec,wait_sec:waitSec},standalone);else{let body={};if(tabId)body.tab_id=tabId;if(reason)body.reason=reason;if(timeoutSec!==void 0)body.timeout_sec=timeoutSec;let quality=numFlag(parsed.flags,"quality");if(quality!==void 0)body.quality=quality;let maxWidth=numFlag(parsed.flags,"max-width");if(maxWidth!==void 0)body.max_width=maxWidth;res=await callDaemonHandoff(config,"POST","/handoff",body)}}else if(sub==="complete"){let id=parsed.positionals[1];if(!id)return process.stderr.write(`Usage: rawcdp handoff complete <handoff_id> [--status done|cancelled] [--cancel] [--note <text>]
`),1;let body={status:parsed.flags.cancel?"cancelled":strFlag(parsed.flags,"status")??"done"},note=strFlag(parsed.flags,"note");if(note)body.note=note;res=await callDaemonHandoff(config,"POST",`/handoff/${encodeURIComponent(id)}/complete`,body)}else return process.stderr.write(`Unknown handoff subcommand: "${sub}". Use: rawcdp handoff <start|list|complete>
`),1}else if(cmd==="fetch"){let url=parsed.positionals[0];if(!url)return process.stderr.write(`Usage: rawcdp fetch <url> [--pick <expr>] [--format auto|json|markdown|text]
`),1;res=await callDaemonOrLocal(config,"browser_fetch",{url,pick:strFlag(parsed.flags,"pick"),format:strFlag(parsed.flags,"format")??"auto",escalate:Boolean(parsed.flags.escalate)},standalone)}else return process.stderr.write(`Unknown command: "${cmd}". Run "rawcdp --help" for usage.
`),1;return process.stdout.write(`${res.text}
`),res.isError?1:0}function flushAndExit(code){process.exitCode=code;let finish=()=>process.exit(code);setTimeout(finish,250).unref(),process.stdout.write("",()=>{process.stderr.write("",finish)})}runCli(process.argv.slice(2)).then((code)=>{if(code!==0)flushAndExit(code)}).catch((err)=>{process.stderr.write(`Fatal: ${err instanceof Error?err.message:String(err)}
`),flushAndExit(1)});
