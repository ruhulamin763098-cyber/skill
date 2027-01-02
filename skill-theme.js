/* Skill ITBD shared theme: one dark/light choice for the dashboard and every tool. */
(function(){
var KEY='skill_itbt_theme';
function saved(){try{return localStorage.getItem(KEY)||localStorage.getItem('ms_theme')||localStorage.getItem('skill_itbt_3der_theme')}catch(e){return null}}
function apply(t,save){
  t=(t==='light')?'light':'dark';
  var r=document.documentElement;
  r.dataset.theme=t;r.style.colorScheme=t;
  r.classList.toggle('skill-light',t==='light');
  r.classList.toggle('skill-dark',t!=='light');r.classList.toggle('dark',t!=='light');
  if(document.body){document.body.classList.toggle('skill-light',t==='light');document.body.classList.toggle('skill-dark',t!=='light')}
  if(save){try{localStorage.setItem(KEY,t);localStorage.setItem('ms_theme',t);localStorage.setItem('skill_itbt_3der_theme',t)}catch(e){}}
  var b=document.getElementById('skillThemeBtn');
  if(b)b.innerHTML=(t==='light'?'&#9789; Dark':'&#9788; Light');var b2=document.getElementById('btnTheme');if(b2)b2.innerHTML=(t==='light'?'&#9789; Dark':'&#9788; Light');
  if(typeof window.syncTheme==='function'){try{window.syncTheme()}catch(e){}}
}
var css='
'+'html.skill-light{--skill-bar-bg:rgba(255,255,255,.94);--skill-bar-fg:#151a2d;--skill-bar-line:#dfe3f2;--skill-bar-btn:#eef1fb}'
+'html.skill-dark{--skill-bar-bg:rgba(10,10,14,.94);--skill-bar-fg:#f4f6ff;--skill-bar-line:#262a3d;--skill-bar-btn:#1b1e2e}'
+'header,#top,header.topbar,.topbar,.top-bar,.app-header,.appbar,.navbar,#toolView .toolbar{'
+'background:var(--skill-bar-bg)!important;color:var(--skill-bar-fg)!important;'
+'border-bottom:1px solid var(--skill-bar-line)!important;backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4);'
+'transition:background .25s ease,color .25s ease,border-color .25s ease}'
+'header :where(h1,h2,h3,strong,span,a,label),#top :where(h1,h2,h3,strong,span,a,label),header.topbar :where(h1,h2,h3,strong,span,a,label),.topbar :where(h1,h2,h3,strong,span,a,label),.top-bar :where(h1,h2,h3,strong,span,a,label),.app-header :where(h1,h2,h3,strong,span,a,label),.navbar :where(h1,h2,h3,strong,span,a,label),#toolView .toolbar :where(strong,span,a,label){color:var(--skill-bar-fg)!important}'
+'#toolView .toolbar .back,#toolView .toolbar .open-new{background:var(--skill-bar-btn)!important;color:var(--skill-bar-fg)!important;border:1px solid var(--skill-bar-line)!important}'
+'#skillThemeBtn{transition:background .25s ease,color .25s ease}' + 'html.skill-light .auth-card{background:#fff!important;color:#151a2d!important;border-color:#dfe3f2!important}html.skill-light .auth-card :where(h1,h2,h3,p,strong){color:#151a2d!important}html.skill-light .plan{background:#f6f7fb!important;color:#151a2d!important}html.skill-light .plan :where(h3,p,li,strong){color:#151a2d!important}';
function favicon(){try{var href='/WhatsApp_Image_2026-12-18_at_3.37.07_PM.jpeg';[['icon','image/jpeg'],['shortcut icon','image/jpeg'],['apple-touch-icon','image/jpeg']].forEach(function(p){var l=document.querySelector('link[rel="'+p[0]+'"]');if(!l){l=document.createElement('link');l.rel=p[0];(document.head||document.documentElement).appendChild(l)}l.type=p[1];l.href=href})}catch(e){}} function inject(){favicon();if(document.getElementById('skill-theme-css'))return;var s=document.createElement('style');s.id='skill-theme-css';s.textContent=css;(document.head||document.documentElement).appendChild(s)}
inject();apply(saved()||'dark',false);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){inject();apply(saved()||document.documentElement.dataset.theme||'dark',false)});
window.addEventListener('storage',function(e){if(e.key===KEY||e.key==='ms_theme'||e.key==='skill_itbt_3der_theme')apply(e.newValue||'dark',true)});
window.addEventListener('message',function(e){var d=e.data;if(d&&d.type==='skill-theme')apply(d.theme,true)});
window.SkillTheme={apply:apply,toggle:function(){apply(document.documentElement.dataset.theme==='light'?'dark':'light',true)}};
})();
