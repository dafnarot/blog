(function(){
'use strict';
var PAGE=15;
var D=null, VISIBLE=[], CAT={}, state={q:'',cat:'',year:''}, shown=0, current=[];
var $=function(id){return document.getElementById(id)};
var q=$('q'), list=$('list');

/* ---------- Hebrew-friendly normalisation (keeps an index map for highlighting) ---------- */
var FIN={'ך':'כ','ם':'מ','ן':'נ','ף':'פ','ץ':'צ'};
var DROP=/[\u0591-\u05BD\u05BF-\u05C7'"׳״`’‘“”]/;
function normMap(s){
  var out='', map=[];
  for(var i=0;i<s.length;i++){
    var c=s[i];
    if(DROP.test(c)) continue;
    if(c==='\u05BE') c='-';
    c=FIN[c]||c.toLowerCase();
    out+=c; map.push(i);
  }
  return {s:out,map:map};
}
function norm(s){return normMap(s).s}
function terms(s){return norm(s).split(/\s+/).filter(function(t){return t.length>0})}

var SYN=[['canva','קנבה','קאנבה','קנווה'],['chatgpt','chat gpt','צט גיפיטי','צט גפט','צאט gpt','צט gpt','gpt'],['gemini','גמיני','גימיני'],['notebook','נוטבוק'],['genially','גניאלי','ג׳ניאלי'],['claude','קלוד'],['zoom','זום'],['google','גוגל'],['whatsapp','וואטסאפ','ווטסאפ','וטסאפ'],['padlet','פדלט'],['ai','בינה מלאכותית'],['nano banana','ננו בננה'],['מדבקה','מדבקות','סטיקר','סטיקרים','sticker'],['חדר בריחה','חדרי בריחה','escape'],['פעילות','פעילויות'],['משחק','משחקים'],['סרטון','סרטונים','וידאו'],['תמונה','תמונות']].map(function(g){return g.map(norm)});
function groups(ts,raw){
  var nq=norm(raw).trim(), out=[];
  ts.forEach(function(t){
    var alts=[t];
    SYN.forEach(function(g){if(g.indexOf(t)>-1) g.forEach(function(a){if(alts.indexOf(a)<0) alts.push(a)})});
    out.push(alts);
  });
  SYN.forEach(function(g){if(g.indexOf(nq)>-1&&nq.indexOf(' ')>-1){out=[g.slice()]}});
  return out;
}
function flat(gs){var a=[];gs.forEach(function(g){g.forEach(function(x){if(a.indexOf(x)<0)a.push(x)})});return a}

/* ---------- light formatting of the post text (wording untouched) ---------- */
function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
var URL_RE=/https?:\/\/[^\s<>()\[\]"]+/g;
function trimUrl(u){var tail='';while(/[.,:;!?…*'’”״]$/.test(u)){tail=u.slice(-1)+tail;u=u.slice(0,-1)}return [u,tail]}
function linkHtml(u){var shown=u;try{shown=decodeURI(u)}catch(e){}return '<a href="'+u+'" target="_blank" rel="noopener">'+shown+'</a>'}
function render(text){
  var keep=[];
  function hold(h){keep.push(h);return '\u0000'+(keep.length-1)+'\u0000'}
  var s=esc(text||'');
  s=s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g,function(m,label,u){
    var plainLabel=label.replace(/\*/g,'').trim();
    if(plainLabel===u||/^https?:/.test(plainLabel)) return hold(linkHtml(u));
    return hold('<a href="'+u+'" target="_blank" rel="noopener">'+label+'</a>');
  });
  s=s.replace(URL_RE,function(m){var p=trimUrl(m);return hold(linkHtml(p[0]))+p[1]});
  var paras=s.split(/\n\s*\n/);
  var html=paras.map(function(p){
    p=p.replace(/^\s+|\s+$/g,'');
    if(!p) return '';
    p=p.split('\n').map(function(line){
      var m=line.match(/^\s*#{1,6}\s+(.*)$/);
      return m?'<span class="h">'+m[1]+'</span>':line;
    }).join('\n');
    p=p.replace(/\*\*([\s\S]+?)\*\*/g,function(m,inner){return inner.trim()?'<strong>'+inner+'</strong>':''});
    p=p.replace(/\*\*/g,'');
    p=p.replace(/(^|[\s(>])\*(?=\S)([^*\n]+?\S)\*(?=$|[\s.,:;!?)<])/gm,'$1<em>$2</em>');
    p=p.replace(/(<\/span>)\n/g,'$1').replace(/\n/g,'<br>');
    return '<p>'+p+'</p>';
  }).join('');
  return html.replace(/\u0000(\d+)\u0000/g,function(m,i){return keep[+i]});
}

/* ---------- highlight inside rendered text nodes ---------- */
function highlight(root,ts){
  if(!ts.length) return 0;
  var walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null), nodes=[], n, hits=0;
  while((n=walker.nextNode())) nodes.push(n);
  nodes.forEach(function(node){
    var s=node.data, nm=normMap(s), ranges=[];
    ts.forEach(function(t){var from=0,k;while((k=nm.s.indexOf(t,from))>-1){ranges.push([nm.map[k],nm.map[k+t.length-1]+1]);from=k+t.length}});
    if(!ranges.length) return;
    ranges.sort(function(a,b){return a[0]-b[0]});
    var merged=[ranges[0]];
    for(var i=1;i<ranges.length;i++){var last=merged[merged.length-1];if(ranges[i][0]<=last[1]) last[1]=Math.max(last[1],ranges[i][1]); else merged.push(ranges[i])}
    var frag=document.createDocumentFragment(), pos=0;
    merged.forEach(function(r){
      if(r[0]>pos) frag.appendChild(document.createTextNode(s.slice(pos,r[0])));
      var mk=document.createElement('mark');mk.textContent=s.slice(r[0],r[1]);frag.appendChild(mk);pos=r[1];hits++;
    });
    if(pos<s.length) frag.appendChild(document.createTextNode(s.slice(pos)));
    node.parentNode.replaceChild(frag,node);
  });
  return hits;
}

/* ---------- dates & subpath-safe media URLs ---------- */
var fmt;
try{fmt=new Intl.DateTimeFormat('he-IL',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Jerusalem'})}catch(e){fmt=null}
function hDate(p){return fmt?fmt.format(new Date(p.ts*1000)):p.date}
function rel(src){
  if(!src) return '';
  if(/^(https?:|data:|blob:|\.\/)/.test(src)) return src;
  return './'+src.replace(/^\/+/,'');
}
function thumb(src){
  var clean=String(src||'').replace(/^\.\//,'').replace(/^\/+/,'');
  if(/^https?:/.test(clean)) return clean;
  return './'+clean.replace(/^media\//,'media/t/');
}

/* ---------- cards ---------- */
function mediaHtml(p){
  var im=p.images||[], out='';
  if(im.length){
    var f=im[0];
    out+='<button type="button" class="cover" data-gal="'+p.id+'" data-i="0" aria-label="פתיחת '+(im.length>1?im.length+' התמונות':'התמונה')+' של הפוסט">'+
      '<img src="'+thumb(f.src)+'" alt="'+esc(f.caption||'תמונה מהפוסט')+'" loading="lazy" decoding="async">'+
      (im.length>1?'<span class="badge">📷 '+im.length+'</span>':'')+'</button>';
    if(im.length>1){
      out+='<div class="strip">'+im.slice(1,5).map(function(x,i){return '<button type="button" data-gal="'+p.id+'" data-i="'+(i+1)+'" aria-label="תמונה '+(i+2)+'"><img src="'+thumb(x.src)+'" alt="" loading="lazy" decoding="async">'+(i===3&&im.length>5?'<span>+'+(im.length-5)+'</span>':'')+'</button>'}).join('')+'</div>';
    }
  }
  return out;
}
function videoNote(p){
  var out='';
  if(p.vids&&p.vids.length){
    out+='<div class="vids">'+p.vids.map(function(v){
      var poster=v.replace(/\.[^.]+$/,'.jpg');
      return '<video controls preload="none" playsinline poster="./media/video/'+esc(poster)+'" src="./media/video/'+esc(v)+'"></video>';
    }).join('')+'</div>';
  }
  else if(p.videos) out+='<p class="mnote">🎬 '+(p.videos===1?'בפוסט המקורי יש גם סרטון':'בפוסט המקורי יש גם '+p.videos+' סרטונים')+' (בקבוצת הפייסבוק)</p>';
  return out;
}
function card(p,ts){
  var el=document.createElement('article');
  el.className='post'+(p.pinned?' is-pinned':''); el.id='p'+p.id;
  var tags=(p.cats||[]).map(function(k){var c=CAT[k];return c?'<button type="button" class="tag" data-cat="'+esc(k)+'">'+c.emoji+' '+esc(c.name)+'</button>':''}).join('');
  var pinBadge=p.pinned?'<span class="pin-badge">📌 נעוץ</span>':'';
  var extLink=(p.link&&/^https?:\/\//i.test(p.link))?'<a class="extbtn" href="'+esc(p.link)+'" target="_blank" rel="noopener">🌐 '+esc(p.linkLabel||'לפתיחת הקישור')+'</a>':'';
  var titleHtml=(p.title&&!(p.text||'').trim().startsWith('#'))?'<p><span class="h"><strong>'+esc(p.title)+'</strong></span></p>':'';
  el.innerHTML='<div class="meta"><time class="date" datetime="'+esc(p.date)+'">'+hDate(p)+'</time>'+pinBadge+tags+'</div>'+
    mediaHtml(p)+'<div class="body">'+titleHtml+p.html+'</div>'+videoNote(p)+
    '<div class="post-actions"><button type="button" class="sharebtn" data-id="'+p.id+'">🔗 שיתוף הפוסט</button>'+extLink+'</div>'+
    (p.gift?'<button type="button" class="giftbtn" data-gift="'+esc(p.gift)+'">🎁 רוצים את המתנה? לחצו כאן</button>':'');
  var body=el.querySelector('.body');
  if(ts.length){
    highlight(body,ts);
    var ex=excerpt(p,ts);
    if(ex){var e=document.createElement('p');e.className='hit';e.textContent=ex;highlight(e,ts);body.before(e)}
  }
  {
    body.classList.add('clamp');
    requestAnimationFrame(function(){
      if(body.scrollHeight>body.clientHeight+4){
        var b=document.createElement('button');b.type='button';b.className='readmore';b.textContent='קראו עוד';b.setAttribute('aria-expanded','false');
        b.addEventListener('click',function(){var open=body.classList.toggle('clamp');b.textContent=open?'קראו עוד':'הצגת פחות';b.setAttribute('aria-expanded',String(!open));if(open) el.scrollIntoView({block:'nearest'})});
        body.after(b);
      } else body.classList.remove('clamp');
    });
  }
  return el;
}

function excerpt(p,ts){
  var plain=p.plain, nm=normMap(plain), best=-1;
  ts.forEach(function(t){var k=nm.s.indexOf(t);if(k>-1&&(best<0||k<best)) best=k});
  if(best<0) return '';
  var at=nm.map[best]; if(at<220) return '';
  var a=Math.max(0,at-60), b=Math.min(plain.length,at+110);
  return '…'+plain.slice(a,b).replace(/\s+/g,' ').trim()+'…';
}

/* ---------- filtering ---------- */
function apply(push){
  var gs=groups(terms(state.q),state.q);
  current=VISIBLE.filter(function(p){
    if(state.cat&&(p.cats||[]).indexOf(state.cat)<0) return false;
    if(state.year&&(p.date||'').slice(0,4)!==state.year) return false;
    for(var i=0;i<gs.length;i++){var ok=false;for(var j=0;j<gs[i].length;j++) if(p.n.indexOf(gs[i][j])>-1){ok=true;break} if(!ok) return false}
    return true;
  });
  list.innerHTML=''; shown=0; more();
  var c=state.cat?CAT[state.cat]:null;
  $('resTitle').textContent=state.q?'תוצאות חיפוש':(c?c.emoji+' '+c.name:(state.year?'פוסטים מ-'+state.year:'הפוסטים החדשים'));
  var bits=[current.length===1?'פוסט אחד':current.length+' פוסטים'];
  if(state.q) bits.push('עבור "'+state.q.trim()+'"');
  if(c&&state.q) bits.push('בנושא '+c.name);
  if(state.year&&(state.q||c)) bits.push('משנת '+state.year);
  $('count').textContent=bits.join(' ')+' · מהחדש לישן';
  $('empty').hidden=current.length>0;
  $('catsSec').hidden=!!state.q;
  $('clearQ').hidden=!state.q;
  Array.prototype.forEach.call(document.querySelectorAll('.chip'),function(ch){ch.setAttribute('aria-pressed',String(ch.dataset.cat===state.cat))});
  $('year').value=state.year;
  if(push!==false){
    var h=new URLSearchParams();
    if(state.cat) h.set('cat',state.cat); if(state.year) h.set('year',state.year); if(state.q) h.set('q',state.q);
    var str=h.toString(); history.replaceState(null,'',str?'#'+str:location.pathname+location.search);
  }
}
function more(){
  var ts=flat(groups(terms(state.q),state.q)), frag=document.createDocumentFragment();
  current.slice(shown,shown+PAGE).forEach(function(p){frag.appendChild(card(p,ts))});
  list.appendChild(frag); shown=Math.min(current.length,shown+PAGE);
  var left=current.length-shown;
  $('more').hidden=left<=0; $('more').textContent='הצגת פוסטים נוספים ('+left+')';
}
function setCat(k,scroll){
  state.cat=(state.cat===k&&scroll!=='force')?'':k; apply();
  if(scroll) $('results').scrollIntoView({behavior:'smooth',block:'start'});
}

/* ---------- lightbox ---------- */
var LB=null, gal=[], gi=0, lastFocus=null;
function lbBuild(){
  LB=document.createElement('div');LB.className='lb';LB.hidden=true;LB.setAttribute('role','dialog');LB.setAttribute('aria-modal','true');LB.setAttribute('aria-label','תמונות מהפוסט');
  LB.innerHTML='<button type="button" class="lbx" aria-label="סגירה">✕</button><button type="button" class="lbn prev" aria-label="התמונה הקודמת">›</button><figure><img alt=""><figcaption></figcaption></figure><button type="button" class="lbn next" aria-label="התמונה הבאה">‹</button><p class="lbc" dir="ltr"></p>';
  document.body.appendChild(LB);
  LB.querySelector('.lbx').addEventListener('click',lbClose);
  LB.querySelector('.prev').addEventListener('click',function(){lbGo(gi-1)});
  LB.querySelector('.next').addEventListener('click',function(){lbGo(gi+1)});
  LB.addEventListener('click',function(e){if(e.target===LB||e.target.tagName==='FIGURE') lbClose()});
  var x0=null;
  LB.addEventListener('touchstart',function(e){x0=e.touches[0].clientX},{passive:true});
  LB.addEventListener('touchend',function(e){if(x0===null) return;var dx=e.changedTouches[0].clientX-x0;if(Math.abs(dx)>45) lbGo(gi+(dx>0?1:-1));x0=null});
  document.addEventListener('keydown',function(e){if(LB.hidden) return;if(e.key==='Escape') lbClose();if(e.key==='ArrowLeft') lbGo(gi+1);if(e.key==='ArrowRight') lbGo(gi-1)});
}
function lbOpen(p,i){if(!LB) lbBuild();gal=p.images;lastFocus=document.activeElement;LB.hidden=false;document.body.style.overflow='hidden';lbGo(i);LB.querySelector('.lbx').focus()}
function lbGo(i){
  gi=(i+gal.length)%gal.length;var x=gal[gi];
  var img=LB.querySelector('img');img.src=rel(x.src);img.alt=x.caption||'תמונה מהפוסט';
  LB.querySelector('figcaption').textContent=x.caption||'';
  LB.querySelector('.lbc').textContent=gal.length>1?(gi+1)+' / '+gal.length:'';
  Array.prototype.forEach.call(LB.querySelectorAll('.lbn'),function(b){b.hidden=gal.length<2});
}
function lbClose(){LB.hidden=true;document.body.style.overflow='';if(lastFocus) lastFocus.focus()}

var BYID={};
/* ---------- boot ---------- */
function build(){
  CAT={}; BYID={};
  (D.categories||[]).forEach(function(c){CAT[c.key]=c});
  VISIBLE=(D.posts||[]).filter(function(p){return !p.hidden});
  VISIBLE.sort(function(a,b){
    var pa=a.pinned?1:0, pb=b.pinned?1:0;
    if(pb!==pa) return pb-pa;
    return (b.ts||0)-(a.ts||0);
  });
  var catCounts={};
  VISIBLE.forEach(function(p){
    BYID[p.id]=p;
    p.html=render(p.text);
    var plain=p.plain=(p.title?p.title+' ':'')+(p.text||'').replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g,'$1').replace(/[*#]/g,'');
    var caps=(p.images||[]).map(function(x){return x.caption||''}).join(' ');
    p.n=norm(plain+' '+caps);
    (p.cats||[]).forEach(function(k){catCounts[k]=(catCounts[k]||0)+1});
  });
  if($('totalCount'))$('totalCount').textContent=VISIBLE.length;
  var cats=$('cats'), chips=$('chips');
  cats.innerHTML=''; chips.innerHTML='';
  var all=document.createElement('button');all.type='button';all.className='chip';all.dataset.cat='';all.innerHTML='הכל <span>'+VISIBLE.length+'</span>';
  all.addEventListener('click',function(){state.cat='';apply()});chips.appendChild(all);
  (D.categories||[]).forEach(function(c){
    var cnt=catCounts[c.key]||0;
    var b=document.createElement('button');b.type='button';b.className='cat';b.dataset.cat=c.key;
    b.innerHTML=(c.image?'<span class="ci"><img src="'+thumb(c.image)+'" alt="" loading="lazy"></span>':'')+'<span class="e" aria-hidden="true">'+c.emoji+'</span><b>'+esc(c.name)+'</b><small>'+esc(c.desc||'')+'</small><span class="n">'+cnt+'</span>';
    b.setAttribute('aria-label',c.name+', '+cnt+' פוסטים');
    b.addEventListener('click',function(){setCat(c.key,'force')});cats.appendChild(b);
    var ch=document.createElement('button');ch.type='button';ch.className='chip';ch.dataset.cat=c.key;ch.innerHTML=c.emoji+' '+esc(c.name)+' <span>'+cnt+'</span>';
    ch.addEventListener('click',function(){setCat(c.key)});chips.appendChild(ch);
  });
  var years={};VISIBLE.forEach(function(p){var y=(p.date||'').slice(0,4);if(y)years[y]=(years[y]||0)+1});
  $('year').innerHTML='<option value="">כל השנים</option>';
  Object.keys(years).sort().reverse().forEach(function(y){var o=document.createElement('option');o.value=y;o.textContent=y+' ('+years[y]+')';$('year').appendChild(o)});
  var h=new URLSearchParams(location.hash.slice(1));
  state.cat=CAT[h.get('cat')]?h.get('cat'):''; state.year=years[h.get('year')]?h.get('year'):''; state.q=h.get('q')||''; q.value=state.q;
  apply(false);
  var pid=h.get('p'); if(pid) showOne(pid);
}
function showOne(pid){
  var p=BYID[pid]||null;
  if(!p) VISIBLE.forEach(function(x){if(String(x.id)===String(pid)) p=x});
  if(!p) return;
  list.innerHTML='';
  var bar=document.createElement('div'); bar.className='onebar';
  bar.innerHTML='<span>📌 פוסט ששותף איתך</span><button type="button" id="allPosts">לכל הפוסטים ←</button>';
  list.appendChild(bar); list.appendChild(card(p,[])); if($('catsSec')) $('catsSec').style.display='none';
  if($('more')) $('more').style.display='none'; if($('count')) $('count').textContent='';
  $('allPosts').addEventListener('click',function(){history.replaceState(null,'',location.pathname+location.search);if($('catsSec')) $('catsSec').style.display='';if($('more')) $('more').style.display='';apply(false)});
  setTimeout(function(){bar.scrollIntoView({block:'start'})},50);
}
window.addEventListener('hashchange',function(){
  if(!D) return;
  var h=new URLSearchParams(location.hash.slice(1));
  var pid=h.get('p');
  if(pid){showOne(pid);return}
  if($('catsSec')) $('catsSec').style.display='';
  if($('more')) $('more').style.display='';
  state.cat=CAT[h.get('cat')]?h.get('cat'):''; state.year=h.get('year')||''; state.q=h.get('q')||''; q.value=state.q;
  apply(false);
});
document.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('.sharebtn'); if(!b) return;
  var url=location.origin+location.pathname+'#p='+b.dataset.id;
  try{fetch('https://abacus.jasoncameron.dev/hit/dafnarot-sites/fb-posts-share').catch(function(){})}catch(_){}
  if(navigator.share){navigator.share({title:'פוסט מדפנה רוט',url:url}).catch(function(){});return}
  var done=function(){var t=b.textContent;b.textContent='✓ הקישור הועתק';setTimeout(function(){b.textContent=t},1800)};
  if(navigator.clipboard) navigator.clipboard.writeText(url).then(done,function(){prompt('העתיקו את הקישור:',url)}); else prompt('העתיקו את הקישור:',url);
});
var timer;
q.addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(function(){state.q=q.value;apply()},140)});
q.addEventListener('keydown',function(e){if(e.key==='Escape'){q.value='';state.q='';apply()} if(e.key==='Enter'){q.blur();$('results').scrollIntoView({behavior:'smooth'})}});
$('clearQ').addEventListener('click',function(){q.value='';state.q='';apply();q.focus()});
$('year').addEventListener('change',function(){state.year=this.value;apply()});
$('more').addEventListener('click',more);
list.addEventListener('click',function(e){var t=e.target.closest('.tag');if(t){setCat(t.dataset.cat,'force');return}var g=e.target.closest('[data-gal]');if(g){lbOpen(BYID[g.dataset.gal],+g.dataset.i)}});
var top=$('top');
window.addEventListener('scroll',function(){top.hidden=window.scrollY<900},{passive:true});
top.addEventListener('click',function(){window.scrollTo({top:0,behavior:'smooth'})});
fetch('./posts.json',{cache:'no-cache'}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(d){D=d;build()}).catch(function(){
  list.innerHTML='<p class="empty">לא הצלחתי לטעון את הפוסטים. נסו לרענן את הדף.</p>';
});
})();

/* ---------- gift signup (Rav Messer) ---------- */
(function(){
  var RAV='https://form2.ravpage.co.il/b796c72260e1646d23470eec3e30af516AF2CCAE', loaded=false;
  var m=document.createElement('div');m.id='giftModal';m.setAttribute('role','dialog');m.setAttribute('aria-modal','true');m.hidden=true;
  m.innerHTML='<div class="gm-box"><button type="button" class="gm-x" aria-label="סגירה">✕</button><p class="gm-kicker">🎁 מתנה מדפנה</p><h3 class="gm-title"></h3><p class="gm-sub">הצטרפו לרשימת התפוצה שלי, והמתנה תגיע אליכם במייל 💙</p><div class="gm-form"></div></div>';
  document.body.appendChild(m);

  function fillGift(){
    var inp=m.querySelector('input[name="fields[120221_List:129170]"]')||m.querySelector('input[name="fields[120300_Personal]"]')||m.querySelector('input[type="hidden"][name*="_List:"]');
    if(inp){inp.value=window.__giftWanted||'';var w=inp.type!=='hidden'&&(inp.closest('.multyfield')||inp.parentNode);if(w) w.style.setProperty('display','none','important');inp.setAttribute('tabindex','-1');}
    return !!inp;
  }
  new MutationObserver(function(){fillGift()}).observe(m,{childList:true,subtree:true});
  m.addEventListener('submit',function(){fillGift()},true);
  function close(){m.hidden=true;document.body.classList.remove('gm-open')}
  m.addEventListener('click',function(e){if(e.target===m||e.target.classList.contains('gm-x')) close()});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!m.hidden) close()});
  document.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('.giftbtn'); if(!b) return;
    var g=(b.dataset.gift||'').replace(/[\s:：\-–]+$/,'');
    m.querySelector('.gm-title').textContent=g;
    window.__giftWanted=g; fillGift();
    m.hidden=false;document.body.classList.add('gm-open');
    if(!loaded){loaded=true;var s=document.createElement('script');s.src=RAV;s.charset='UTF-8';m.querySelector('.gm-form').appendChild(s)}
    try{fetch('https://abacus.jasoncameron.dev/hit/dafnarot-sites/fb-posts-gift-click').catch(function(){})}catch(_){}
  });
})();

/* ---------- instant gift after Rav signup (subpath-safe) ---------- */
(function(){
  function cleanKey(s){return String(s||'').replace(/[\s:：\-–]+$/,'').trim()}
  document.addEventListener('submit',function(e){if(e.target.closest&&e.target.closest('#giftModal')){try{localStorage.setItem('dr_gift',JSON.stringify({g:window.__giftWanted||'',t:Date.now()}))}catch(_){}}},true);
  var qs=location.search+location.hash; if(!/[?&#]thanks/.test(qs)) return;
  var s=null;try{s=JSON.parse(localStorage.getItem('dr_gift')||'null')}catch(_){}
  fetch('./gifts.json?'+Date.now(),{cache:'no-cache'}).then(function(r){return r.json()}).catch(function(){return {}}).then(function(G){
    var g=s&&s.g, L=null;
    if(g){
      if(G[g]) L=G[g];
      else {
        var cg=cleanKey(g);
        Object.keys(G).forEach(function(k){if(!L&&cleanKey(k)===cg) L=G[k]});
      }
    }
    if(typeof L==='string')L=[['🎁 להורדת המתנה',L]];
    var url=L&&L.length;
    var d=document.createElement('div');d.id='thanksBox';d.setAttribute('role','dialog');
    d.innerHTML='<div class="gm-box"><button type="button" class="gm-x" aria-label="סגירה">✕</button><p class="gm-kicker">🎉 תודה שהצטרפתם!</p>'+(url?'<h3 class="gm-title"></h3><div class="gm-dls"></div>':'<p class="gm-sub">המתנה בדרך אליכם במייל 💙</p>')+'</div>';
    if(url){d.querySelector('.gm-title').textContent=g;var w=d.querySelector('.gm-dls');L.forEach(function(x){var a=document.createElement('a');a.className='gm-dl';a.target='_blank';a.rel='noopener';a.textContent=x[0];a.href=x[1];w.appendChild(a)})}
    document.body.appendChild(d);
    d.addEventListener('click',function(e){if(e.target===d||e.target.classList.contains('gm-x'))d.remove()});
    try{fetch('https://abacus.jasoncameron.dev/hit/dafnarot-sites/fb-posts-gift-download').catch(function(){})}catch(_){}
  });
})();
