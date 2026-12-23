const $ = id => document.getElementById(id);
const titles = { home: 'Welcome back.', settings: 'Launcher settings.', storage: 'Storage & repair.' };
let toastTimer;
function toast(message) { $('toast').textContent = message; $('toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer=setTimeout(()=> $('toast').classList.remove('visible'),3500); }
function fmt(bytes) { if(!Number.isFinite(bytes))return 'Unavailable'; const unit=['B','KB','MB','GB'];let n=bytes,i=0;while(n>=1024&&i<unit.length-1){n/=1024;i++}return `${n.toFixed(i?1:0)} ${unit[i]}`; }
async function refreshSize() { try { const size=fmt(await window.desktop.cacheSize()); $('home-size').textContent=size; $('storage-size').textContent=size; } catch { $('home-size').textContent='Unavailable'; $('storage-size').textContent='Unavailable'; } }
for(const button of document.querySelectorAll('nav button')) button.addEventListener('click',()=>{
  const tab=button.dataset.tab;
  for(const n of document.querySelectorAll('nav button')) n.classList.toggle('active',n===button);
  for(const n of document.querySelectorAll('.tab')) n.classList.toggle('hidden',n.id!==tab);
  $('title').textContent=titles[tab]; if(tab==='storage')refreshSize();
});
(async()=>{ const config=await window.desktop.getSettings(); for(const key of Object.keys(config)) if($(key))$(key).checked=!!config[key]; $('update').textContent=await window.desktop.getUpdateStatus(); refreshSize(); })();
for(const key of ['autoUpdates','closeLauncherOnPlay','hardwareAcceleration','enableSilly','enableValveRestore']) $(key).addEventListener('change',async()=>{
  const values={};for(const name of ['autoUpdates','closeLauncherOnPlay','hardwareAcceleration','enableSilly','enableValveRestore'])values[name]=$(name).checked;
  await window.desktop.saveSettings(values);toast(key==='hardwareAcceleration'?'Saved — restart launcher to apply.':(key==='enableSilly'||key==='enableValveRestore')?'Saved — close and reopen the game to apply.':'Settings saved.');
});
$('play').onclick=async()=>{const result=await window.desktop.play();if(!result?.ok)toast(result?.error||'Unable to start game.');};
$('clear').onclick=async()=>{const result=await window.desktop.clearCache();toast(result.message||result.error);refreshSize();};
$('reset').onclick=async()=>{const result=await window.desktop.resetProfile();toast(result.message||result.error);refreshSize();};
$('check-updates').onclick=async()=>{const result=await window.desktop.checkUpdates();$('update').textContent=result;toast(result);};
window.desktop.onUpdateStatus(status=>$('update').textContent=status);

// A registered script is not necessarily running; show actual in-page diagnostics.
function showMods(state) {
  if (!state) return;
  $('mod-status').textContent = `SillyV3: ${state.silly || 'Off'} | Valve Restore: ${state.valve || 'Off'}`;
}
window.desktop.getModStatus().then(showMods).catch(console.warn);
window.desktop.onModStatus(showMods);
