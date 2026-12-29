// Build-specific export names live here, rather than in every renderer operation.
// This function is also serialized into the supervised native renderer.
export async function nativeModule(kind = 'main', runtime = globalThis, importer = url => import(url)) {
 const build = runtime.electronBridge?.getSentryInitOptions?.()?.appVersion ?? runtime.electronBridge?.sentryInitOptions?.appVersion;
 if (!['main', 'actions'].includes(kind)) throw Error('NATIVE_INCOMPATIBLE');
 if (build === '26.915.31945') return importer(kind === 'actions'
  ? 'app://-/assets/register-app-actions-a2e5974b9821.js'
  : 'app://-/assets/app-initial-430deae5a13a.js');
 if (build === '26.1218.51550') {
  // The desktop client exports the live module loader from its entry module.
  // Always resolve the loaded instance. A second copy has independent services.
  const entry = 'app://-/assets/348410.31468bbfc6.js';
  if (runtime.document && !Array.from(runtime.document.scripts).some(script => script.src === entry))
   throw Error('NATIVE_INCOMPATIBLE');
  const {__webpack_require__: modules} = await importer(entry);
  if (typeof modules !== 'function' || typeof modules.e !== 'function') throw Error('NATIVE_INCOMPATIBLE');
  if (kind === 'actions') {
   await modules.e(40881);
   const actions = modules('ZohB');
   if (typeof actions?.appActionRegistry?.get?.('app.get_summary') !== 'function')
    throw Error('NATIVE_INCOMPATIBLE');
   return actions;
  }
  const services = modules('J3me').appServices;
  if (!services || typeof services.accountInfo?.readAccountInfo !== 'function' ||
      typeof services.appActions?.runInPrimaryWindow !== 'function') throw Error('NATIVE_INCOMPATIBLE');
  const thread = modules('ICEI'), picker = modules('QOAZ'), submit = modules('W3nr');
  const m = {
   M9: { accessInputs: services.accountInfo, appActions: services.appActions },
   kWt: modules('zVVO').CodexRequest, $rn: modules('FCmK')._,
   dWt: modules('ji7G').c, eWt: modules('CN2q').createChatGptThreadId,
   mDt: submit.submitChatGPTCompletion, lDt: modules('zBtI').L,
   lzt: thread.j, Nzt: thread.F, gzt: thread.O, hzt: thread.u, Tzt: thread.S,
   CUt: modules('PR1L').e, UNt: picker.y, VNt: picker.L, czt: modules('mnex').q,
   z$: submit.submitChatGPTRegeneration, directRegeneration: true,
   parseModels: modules('Y2kC').s, modelDisabled: modules('Y2kC').G,
  };
  if (typeof m.kWt?.getRequestTarget !== 'function' || typeof m.$rn?.getInstance !== 'function' ||
      ['mDt','lDt','eWt','czt','z$'].some(key => typeof m[key] !== 'function') ||
      ['dWt','lzt','Nzt','gzt','hzt','Tzt','CUt','UNt','VNt'].some(key => m[key] == null))
   throw Error('NATIVE_INCOMPATIBLE');
  return m;
 }
 if (build === '26.1007.21434') {
  if (kind === 'actions') return importer('app://-/assets/register-app-actions-59f7542a0c68.js');
  const [shared, initial, primary] = await Promise.all([
   importer('app://-/assets/app-shared-2d77298f0100.js'),
   importer('app://-/assets/app-initial-ed5807835d97.js'),
   importer('app://-/assets/app-primary-f49030709665.js'),
  ]);
  const m = {
   M9: shared.fN, kWt: shared.$wt, $rn: shared.TFt,
   dWt: shared.avt, eWt: shared.Hyt,
   mDt: initial.yRt, lDt: initial.wKt, lzt: initial.MRn,
   Nzt: initial.ozn, gzt: initial.VRn, hzt: initial.zRn,
   Tzt: initial.QRn, CUt: initial.oMn, UNt: initial.Uwn,
   VNt: initial.Vwn, czt: initial.eCn, z$: primary.cy,
  };
  if (!m.M9?.accessInputs || typeof m.kWt?.getRequestTarget !== 'function' ||
      typeof m.$rn?.getInstance !== 'function' ||
      ['mDt','lDt','eWt','czt','z$'].some(key => typeof m[key] !== 'function') ||
      ['dWt','lzt','Nzt','gzt','hzt','Tzt','CUt','UNt','VNt'].some(key => m[key] == null))
   throw Error('NATIVE_INCOMPATIBLE');
  return m;
 }
 if (build !== '26.928.31416') throw Error('NATIVE_UNSUPPORTED_BUILD');
 if (kind === 'actions') return importer('app://-/assets/register-app-actions-3ec531e6a3f0.js');
 const [shared, initial, primary] = await Promise.all([
  importer('app://-/assets/app-shared-166a71c7def5.js'),
  importer('app://-/assets/app-initial-be5a841fcc6f.js'),
  importer('app://-/assets/app-primary-dc07dd266e75.js'),
 ]);
 const m = {
  M9: shared.Vk, kWt: shared.hvt, $rn: shared.XAt,
  dWt: shared.Adt, eWt: shared.ppt,
  mDt: initial.XDt, lDt: initial.RAt, lzt: initial.yOn,
  Nzt: initial.qOn, gzt: initial.OOn, hzt: initial.EOn,
  Tzt: initial.zOn, CUt: initial.fEn, UNt: initial.Qcn,
  VNt: initial.Zcn, czt: initial.Pbn, z$: primary.ay,
 };
 if (!m.M9?.accessInputs || typeof m.kWt?.getRequestTarget !== 'function' ||
     typeof m.$rn?.getInstance !== 'function' ||
     ['mDt','lDt','eWt','czt','z$'].some(key => typeof m[key] !== 'function') ||
     ['dWt','lzt','Nzt','gzt','hzt','Tzt','CUt','UNt','VNt'].some(key => m[key] == null))
  throw Error('NATIVE_INCOMPATIBLE');
 return m;
}
