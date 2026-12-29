// Offline-launch/read-only compatibility check for the host's idle update workflow.
// Run with the ordinary runtime stopped, its private profile mounted, and X/DBus ready.
// --catalog selects one chat only in an offline profile copy to check read-only preparation.
// No sends, receipt changes, authentication extraction or generic RPC endpoint.
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFileSync,openSync,closeSync} from 'node:fs';
import {NativePipe} from './pipe.mjs';
import {NativeRendererReader} from './renderer.mjs';
import {nativeModule} from './compatibility.mjs';
const binding=JSON.parse(readFileSync('/data/native-adapter/binding.json','utf8'));
const ids=process.argv.slice(2);
const checkCatalog=ids[0]==='--catalog';
if(checkCatalog)ids.shift();
if(ids.length>3||ids.some(id=>!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)))throw Error('INVALID_CONVERSATIONS');
const log=openSync('/data/logs/compatibility-app.log','a',0o600);
const child=spawn('/usr/bin/chatgpt',['--disable-gpu','--remote-debugging-pipe'],{stdio:['ignore',log,log,'pipe','pipe']});closeSync(log);
const pipe=new NativePipe(child.stdio[3],child.stdio[4]),reader=new NativeRendererReader({transport:pipe});
const report={compatible:false,checks:{},history:[]};
const guard='!!document.querySelector("[data-testid=app-shell-header-context-menu-surface]")';
try {
 for(let i=0;;i++)try{
  const account=await reader.inspectAccount();
  if(account.accountFingerprint!==binding.accountFingerprint)throw Error('NATIVE_ACCOUNT_MISMATCH');
  report.build=account.build;report.checks.account=true;break;
 }catch(e){if(i>=30||e.message==='NATIVE_ACCOUNT_MISMATCH')throw e;await new Promise(r=>setTimeout(r,1000));}
 const expression=`(async()=>{const nativeModule=${nativeModule.toString()};const m=await nativeModule(),registry=(await nativeModule('actions')).appActionRegistry;let scope;const original=registry.get('app.get_summary');const capture=(input,context)=>{scope=context?.scope;return original(input,context)};registry.set('app.get_summary',capture);try{await m.M9.appActions.runInPrimaryWindow({action:{type:'app.get_summary'}})}finally{if(registry.get('app.get_summary')===capture)registry.set('app.get_summary',original)};if(!scope?.get)throw Error('NATIVE_SCOPE_UNAVAILABLE');const stream=scope.get(m.CUt);return {actions:typeof original==='function',completion:typeof stream?.startCompletionStream==='function'&&typeof stream?.createCompletionStreamHandlers==='function',route:scope.value.routeKind,status:scope.value.conversationId?scope.get(m.Nzt,m.eWt(scope.value.conversationId)):null}})()`;
 Object.assign(report.checks,await pipe.evaluateMain(expression,guard,AbortSignal.timeout(20000)));
 if(!report.checks.actions||!report.checks.completion)throw Error('NATIVE_INCOMPATIBLE');
 report.compatible=true;
 let choice;
 try{
  const models=await reader.readModels({accountFingerprint:binding.accountFingerprint});
  choice=models.versions.filter(v=>v.enabled).flatMap(v=>v.presets).find(p=>p.available);
  report.models={count:models.versions.length};
 }
 catch(e){report.models={error:e.message};}
 if(checkCatalog) {
  const catalog=await reader.readCatalog({accountFingerprint:binding.accountFingerprint,offset:0});
  report.catalog={count:catalog.items.length};
  if(!ids.length&&catalog.items.length)ids.push(catalog.items[0].id);
 }
 for(const conversationId of ids)try{
  const g=await reader.readConversationGraph({conversationId,accountFingerprint:binding.accountFingerprint});
  report.history.push({nodes:Object.keys(g.mapping).length,current:!!g.mapping?.[g.current_node]});
 }catch(e){report.history.push({error:e.message});}
 if(checkCatalog&&(!report.models?.count||!report.catalog?.count||report.history.some(h=>!h.nodes||!h.current)))throw Error('NATIVE_READ_CHECK_FAILED');
 if(checkCatalog){
  if(!choice)throw Error('NATIVE_NO_AVAILABLE_MODEL');
  const conversationId=ids[0],accountFingerprint=binding.accountFingerprint;
  await reader.selectConversation({conversationId,accountFingerprint});
  const prepared=await reader.prepareDispatch({conversationId,accountFingerprint,key:randomUUID(),
   userMessageId:randomUUID(),text:'',attachments:[],model:choice.model,effort:choice.effort});
  if(!prepared?.parentId||prepared.model!==choice.model||prepared.effort!==choice.effort)
    throw Error('NATIVE_PREPARATION_FAILED');
  report.checks.prepared=true;
 }
}catch(e){report.error=e.message;process.exitCode=1;}
finally {
 console.log(JSON.stringify(report,(k,v)=>k==='error'&&!/^NATIVE_[A-Z_]+$/.test(v)?'NATIVE_CHECK_FAILED':v));pipe.close();child.kill('SIGTERM');
 await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,3000))]);
 if(child.exitCode===null)child.kill('SIGKILL');
}
