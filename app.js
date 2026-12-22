/*
  9 SẠCH YEP 2026 · Audience voting, stage screen, and authenticated admin.
  Production uses Supabase RPC + RLS. Empty config.js => offline SINGLE-BROWSER DEMO.
  DEMO mode is NOT real multi-device voting and must never be used for the live event.
*/
(() => {
  'use strict';
  const root = document.getElementById('root');
  const cfg = window.NS_CONFIG || {};
  const DEMO = !(cfg.supabaseUrl && cfg.supabasePublishableKey);
  const page = location.pathname.replace(/\/+$/, '') === '/admin' ? 'admin' :
    location.pathname.replace(/\/+$/, '') === '/screen' ? 'screen' : 'vote';
  const SUPABASE_READY = DEMO || (window.supabase && typeof window.supabase.createClient === 'function');
  const supa = (!DEMO && SUPABASE_READY) ? window.supabase.createClient(
    cfg.supabaseUrl, cfg.supabasePublishableKey,
    { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
  ) : null;
  const KEY = '9sach_yep_demo_store_v1';
  const DEVICE_KEY = '9sach_yep_demo_device';
  const $ = s => document.querySelector(s);
  const escape = s => String(s ?? '').replace(/[&<>"']/g, x =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]);
  const uuid = () => (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() :
    'd' + Date.now() + '-' + Math.random().toString(36).slice(2);
  const formatTime = ms => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  const parseDate = s => s ? Date.parse(s) : 0;
  const now = () => Date.now() + app.offset;
  const qrSrc = (url, size = 170) =>
    `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&margin=10&data=${encodeURIComponent(url)}`;
  const audienceUrl = location.origin + '/';
  const stageUrl = location.origin + '/screen';
  let app = { state:null, offset:0, renderedPhase:null, renderRoundId:null,
    fetching:false, reloading:false, admin:false, adminChecked:false,
    stats:null, pending:null, busy:false, lastRevealFetch:'', lastVoteUser:false };
  let toastTimer = 0;
  let refreshTimer = 0;

  function demoInitialize() {
    try { if (localStorage.getItem(KEY)) return; } catch (_) { /* ignore */ }
    const contestants = Array.from({length:5}, (_,i) =>
      ({id:'contestant-' + (i+1), slot:i+1, name:'Thí sinh ' + String(i+1).padStart(2,'0')}));
    const d = {
      event:{title:'9 SẠCH YEAR END PARTY 2026',subtitle:'THE VOICE OF 9 SẠCH',background_path:null},
      contestants, round:{id:uuid(),kind:'main',state:'ready',started_at:null,ends_at:null,
        paused_remaining_ms:null,closed_at:null,reveal_at:null},
      entries:contestants.map(c => ({...c})), votes:[]
    };
    localStorage.setItem(KEY,JSON.stringify(d));
  }
  function demoRead() {
    demoInitialize();
    try { return JSON.parse(localStorage.getItem(KEY)); } catch (_) {
      localStorage.removeItem(KEY); demoInitialize(); return JSON.parse(localStorage.getItem(KEY));
    }
  }
  function demoWrite(d) { localStorage.setItem(KEY,JSON.stringify(d)); }
  function demoDevice() {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) { id=uuid(); localStorage.setItem(DEVICE_KEY,id); }
    return id;
  }
  function demoPhase(d, at = Date.now()) {
    const r = d.round;
    if (r.state === 'ready') return 'ready';
    if (r.state === 'paused') return 'paused';
    if (r.state === 'live') return at < parseDate(r.ends_at) ? 'live' :
      at < parseDate(r.ends_at)+3000 ? 'countdown' : 'results';
    if (r.state === 'closed') return at < parseDate(r.reveal_at) ? 'countdown' : 'results';
    return 'ready';
  }
  function demoSnapshot() {
    const d = demoRead();
    const phase = demoPhase(d);
    const v = d.votes.filter(x => x.round_id === d.round.id);
    return {server_now:Date.now(),event:d.event,
      round:{...d.round,phase},entries:d.entries,
      results:phase==='results' ? d.entries.map(c => ({...c,
        votes:v.filter(x => x.contestant_id===c.id).length})) : null,
      has_voted:v.some(x => x.voter_id===demoDevice())};
  }
  function demoStats() {
    const d=demoRead(), v=d.votes.filter(x=>x.round_id===d.round.id);
    return {round_id:d.round.id,total:v.length,entries:d.entries.map(c=>({...c,
      votes:v.filter(x=>x.contestant_id===c.id).length}))};
  }
  function demoCommand(method, params={}) {
    const d=demoRead(), p=demoPhase(d), r=d.round, stamp=Date.now();
    if(method==='cast_vote') {
      if(p!=='live') throw Error('Bình chọn đã đóng hoặc chưa mở');
      if(d.votes.some(x=>x.round_id===r.id && x.voter_id===demoDevice()))
        throw Error('Bạn đã bình chọn trong vòng này');
      if(!d.entries.some(c=>c.id===params.p_contestant_id)) throw Error('Thí sinh không hợp lệ');
      d.votes.push({round_id:r.id,voter_id:demoDevice(),contestant_id:params.p_contestant_id});
    } else if(method==='admin_save_details') {
      if(p!=='ready') throw Error('Chỉ sửa tên khi chưa bắt đầu');
      if(params.p_names.length!==5 || params.p_names.some(n=>!n.trim())) throw Error('Cần đủ 5 tên');
      d.event.title=params.p_title.trim(); d.event.subtitle=params.p_subtitle.trim();
      d.contestants.forEach((c,i)=>{c.name=params.p_names[i].trim();});
      d.entries.forEach(e=>{e.name=d.contestants.find(c=>c.id===e.id).name;});
    } else if(method==='admin_set_background') {
      d.event.background_path=params.p_path;
    } else if(method==='admin_start_round') {
      if(p!=='ready') throw Error('Không thể bắt đầu');
      Object.assign(r,{state:'live',started_at:new Date(stamp).toISOString(),
        ends_at:new Date(stamp+180000).toISOString(),paused_remaining_ms:null,
        closed_at:null,reveal_at:null});
    } else if(method==='admin_pause_round') {
      if(p!=='live') throw Error('Không thể tạm dừng');
      r.paused_remaining_ms=Math.max(1,parseDate(r.ends_at)-stamp);r.state='paused';
    } else if(method==='admin_resume_round') {
      if(p!=='paused') throw Error('Vòng chưa tạm dừng');
      r.ends_at=new Date(stamp+r.paused_remaining_ms).toISOString();
      r.paused_remaining_ms=null;r.state='live';
    } else if(method==='admin_close_round') {
      if(!['live','paused'].includes(p)) throw Error('Vòng không đang mở');
      r.state='closed';r.closed_at=new Date(stamp).toISOString();
      r.reveal_at=new Date(stamp+3000).toISOString();r.paused_remaining_ms=null;
    } else if(method==='admin_prepare_new_round') {
      if(!['ready','results'].includes(p)) throw Error('Hãy kết thúc và công bố vòng hiện tại');
      d.round={id:uuid(),kind:'main',state:'ready',started_at:null,
        ends_at:null,paused_remaining_ms:null,closed_at:null,reveal_at:null};
      d.entries=d.contestants.map(c=>({...c}));
    } else if(method==='admin_prepare_runoff') {
      if(p!=='results') throw Error('Chưa công bố kết quả');
      const stats=demoStats(), max=Math.max(...stats.entries.map(x=>x.votes));
      const ties=stats.entries.filter(x=>x.votes===max);
      if(max===0 || ties.length<2) throw Error('Không có trường hợp hòa điểm cao nhất');
      d.round={id:uuid(),kind:'runoff',state:'ready',started_at:null,
        ends_at:null,paused_remaining_ms:null,closed_at:null,reveal_at:null};
      d.entries=ties.map(({id,slot,name})=>({id,slot,name}));
    } else if(method==='demo_seed_votes') {
      const expected=[21,38,30,55,42], n=d.entries.length;
      for(let i=0;i<n;i++) for(let j=0;j<(expected[i]||19);j++) {
        const id='sample-'+r.id+'-'+i+'-'+j;
        if(!d.votes.some(v=>v.voter_id===id && v.round_id===r.id))
          d.votes.push({round_id:r.id,voter_id:id,contestant_id:d.entries[i].id});
      }
    } else throw Error('Lệnh không hợp lệ');
    demoWrite(d);
    return {ok:true};
  }

  function backgroundUrl(path) {
    if(!path) return '';
    if(DEMO) return path;
    return supa.storage.from('stage-backgrounds').getPublicUrl(path).data.publicUrl;
  }
  function backgroundStyle() {
    const url=backgroundUrl(app.state?.event?.background_path);
    // Hình nền người dùng upload được xác thực theo MIME và giới hạn dung lượng.
    return url ? `style="--backdrop:url(&quot;${escape(url)}&quot;)"` : '';
  }
  async function rpc(name, params={}) {
    if(DEMO) return demoCommand(name,params);
    const {data,error}=await supa.rpc(name,params);
    if(error) throw new Error(error.code==='23505' ? 'Bạn đã bình chọn trong vòng này' : error.message);
    return data;
  }
  function getPhase() {
    const r=app.state?.round;
    if(!r) return 'ready';
    if(r.state==='ready') return 'ready';
    if(r.state==='paused') return 'paused';
    if(r.state==='live') return now()<parseDate(r.ends_at) ? 'live' :
      now()<parseDate(r.ends_at)+3000 ? 'countdown' : 'results';
    if(r.state==='closed') return now()<parseDate(r.reveal_at) ? 'countdown' : 'results';
    return 'ready';
  }
  function remainingMs() {
    const r=app.state?.round;
    if(!r || r.state==='ready') return 180000;
    if(r.state==='paused') return r.paused_remaining_ms || 0;
    return Math.max(0,parseDate(r.ends_at)-now());
  }
  function secondsUntilReveal() {
    const r=app.state?.round;
    const reveal=r.state==='closed' ? parseDate(r.reveal_at) : parseDate(r.ends_at)+3000;
    return Math.max(1,Math.ceil((reveal-now())/1000));
  }
  async function loadState(opts={}) {
    if(app.fetching && !opts.force) return;
    app.fetching=true;
    try {
      const snapshot=DEMO ? demoSnapshot() : (await supa.rpc('get_public_state'));
      if(!DEMO && snapshot.error) throw snapshot.error;
      const data=DEMO ? snapshot : snapshot.data;
      if(!data || !data.round) throw Error('Dữ liệu sự kiện chưa sẵn sàng');
      app.offset=Number(data.server_now)-Date.now();
      const oldRound=app.state?.round?.id;
      app.state=data;
      if(oldRound!==data.round.id) {app.stats=null;app.lastRevealFetch='';}
      if(page==='admin' && app.admin && !DEMO) void loadAdminStats(false);
      const activeInput=document.activeElement;
      const inAdminInput=page==='admin' && activeInput &&
        (activeInput.matches('input[type="text"], input[type="email"], input[type="password"]'));
      if(!inAdminInput || opts.force) render();
    } catch(err) { showError('Không tải được dữ liệu: '+(err.message||String(err))); }
    finally {app.fetching=false;}
  }
  async function loadAdminStats(reRender=true) {
    if(!app.admin) return;
    try {
      const stats=DEMO ? demoStats() : await rpc('admin_get_stats');
      const same=app.stats?.round_id===stats.round_id;
      app.stats=stats;
      if(reRender && same) {
        const total=$('[data-vote-total]');
        if(total) total.textContent=String(stats.total);
        stats.entries.forEach(e=>{
          const cell=document.querySelector(`[data-stats-id="${e.id}"]`);
          if(cell) cell.textContent=String(e.votes);
        });
      }
    } catch(err) { console.warn('Stats:',err.message); }
  }
  function statusFor(phase) {
    switch(phase) {
      case 'ready': return {symbol:'♫',title:'Cổng bình chọn chưa mở',label:'CHỜ BẮT ĐẦU'};
      case 'live': return {symbol:'●',title:'Bình chọn đang diễn ra',label:'ĐANG MỞ BÌNH CHỌN'};
      case 'paused': return {symbol:'Ⅱ',title:'Bình chọn đang tạm dừng',label:'TẠM DỪNG'};
      case 'countdown': return {symbol:'★',title:'Đã khóa phiếu • Chuẩn bị công bố',label:'ĐẾM NGƯỢC'};
      default: return {symbol:'🏆',title:'Đã công bố kết quả',label:'HOÀN TẤT'};
    }
  }
  function topbar(screen=false) {
    return `<header class="topbar wrap">
      <a class="brand" href="/" aria-label="9 Sạch, trang bình chọn">
        <span class="brand-symbol">9</span>
        <span><span class="brand-name">9 SẠCH</span><span class="brand-sub">YEAR END PARTY</span></span>
      </a>
      <div class="top-actions">${screen?'<span class="pill"><span class="dot"></span>SÂN KHẤU TRỰC TIẾP</span>':''}
        ${page==='vote'?'<a class="navlink" href="/screen">Màn hình sân khấu ↗</a>':''}
        ${page==='screen'?'<button class="btn btn-outline" data-action="fullscreen">⛶ Toàn màn hình</button>':''}
        ${page==='admin'?'<a class="navlink" href="/">Trang khán giả ↗</a>':'<a class="navlink" href="/admin">Quản trị</a>'}
      </div></header>`;
  }
  function ribbon() {return DEMO?'<div class="demo-ribbon">CHẾ ĐỘ DEMO • Chưa kết nối cơ sở dữ liệu • Chỉ đồng bộ trong cùng trình duyệt</div>':'';}
  function shell(content,screen=false) {
    return `<div class="shell ${screen?'screen-shell':''}" ${backgroundStyle()}>${ribbon()}${topbar(screen)}${content}</div>`;
  }
  function candidates(phase) {
    return `<div class="contestants">${(app.state.entries||[]).map((c,i)=>
      `<button class="candidate" data-vote="${escape(c.id)}" ${phase==='live'?'':'disabled'}
        aria-label="Bình chọn cho ${escape(c.name)}">
        <div class="candidate-id"><span>TIẾT MỤC ${String(i+1).padStart(2,'0')}</span><span>✧</span></div>
        <div class="candidate-number">${String(i+1).padStart(2,'0')}</div>
        <h3>${escape(c.name)}</h3>
        <div class="candidate-cta">${phase==='live'?'BÌNH CHỌN NGAY':'ĐANG CHỜ MỞ'}<span>↗</span></div>
      </button>`).join('')}</div>`;
  }
  function statusPanel(phase) {
    const s=statusFor(phase);
    return `<section class="status-panel" aria-live="polite">
      <div class="status-left"><div class="status-icon">${s.symbol}</div><div>
        <div class="status-label">${s.label}</div><div class="status-title">${s.title}</div>
      </div></div><div class="timer-box"><div class="timer-caption">THỜI GIAN CÒN LẠI</div>
        <strong data-timer>${formatTime(remainingMs())}</strong></div></section>`;
  }
  function votePage(phase) {
    const ev=app.state.event;
    let content;
    if(phase==='countdown') content=`<section class="success-hero"><div class="big">🎤</div>
      <h2>Đã khóa cổng bình chọn</h2><p>Chỉ còn vài giây nữa để công bố tiết mục được yêu thích nhất.</p>
      <div class="giant-clock" data-reveal>${secondsUntilReveal()}</div></section>`;
    else if(phase==='results') content=resultsMarkup(true);
    else if(app.state.has_voted) content=`<section class="success-hero">
      <div class="big">💛</div><h2>Đã ghi nhận bình chọn!</h2>
      <p>Cảm ơn bạn đã tiếp sức cho tiết mục yêu thích. Mỗi người chỉ có một phiếu trong vòng này.</p>
      ${phase==='live'?`<div class="pill"><span class="dot"></span>Kết quả sẽ được công bố sau ${formatTime(remainingMs())}</div>`:''}
      ${phase==='paused'?'<div class="pill">Bình chọn đang tạm dừng</div>':''}
    </section>`;
    else content=`${statusPanel(phase)}
      <section><div class="section-heading"><div>
        <h2>Chọn tiết mục bạn yêu thích</h2>
        <p>Chạm vào một thí sinh để gửi phiếu bình chọn của bạn.</p></div>
        <span class="tiny-count">${app.state.entries.length} tiết mục</span></div>
        ${candidates(phase)}</section>`;
    return shell(`<main class="wrap">
      <div class="hero"><span class="eyebrow">${escape(ev.subtitle)}</span>
        <h1>CHẠM ĐỂ <em>TỎA SÁNG</em><br/>CÙNG 9 SẠCH</h1>
        <p class="hero-desc">${escape(ev.title)} · Mỗi lượt bình chọn là một lời cổ vũ dành cho tài năng bạn yêu thích.</p>
        <div class="stage-line"></div></div>${content}
      <footer class="footer-note">✦ Mỗi thiết bị / phiên đăng nhập ẩn danh chỉ được 1 phiếu hợp lệ mỗi vòng. <b>9 SẠCH YEP</b></footer>
    </main>`);
  }
  function outcome() {
    const entries=app.state?.results||[];
    if(!entries.length) return {entries:[],winners:[],max:0,total:0};
    const max=Math.max(...entries.map(e=>Number(e.votes)||0));
    const winners=max>0 ? entries.filter(e=>Number(e.votes)===max) : [];
    return {entries,winners,max,total:entries.reduce((a,e)=>a+Number(e.votes||0),0)};
  }
  function resultsMarkup(compact=false) {
    const {entries,winners,max,total}=outcome();
    if(!entries.length) return `<div class="screen-main" style="padding:60px 0"><h2>Đang xác nhận kết quả...</h2>
      <p>Dữ liệu chỉ được mở sau khi hoàn thành đếm ngược.</p></div>`;
    const cols=entries.length;
    const bars=entries.map((e,i)=>{
      const n=Number(e.votes)||0, isWinner=winners.some(w=>w.id===e.id);
      const height=Math.max(2, max>0 ? Math.round(n/max*91) : 2);
      return `<div class="bar-item"><div class="bar-track"><div class="bar ${isWinner?'winner':''}"
        style="--h:${height}%;animation-delay:${i*110}ms" aria-label="${escape(e.name)}: ${n} phiếu">
        <span class="bar-number">${n}</span></div></div>
        <div class="bar-label">${isWinner?'🏆 ':''}${escape(e.name)}<small>Tiết mục ${String(i+1).padStart(2,'0')}</small></div></div>`;
    }).join('');
    const winnerTitle=!winners.length?'Chưa có phiếu bình chọn hợp lệ':winners.length>1 ?
      'ĐỒNG DẪN ĐẦU: '+winners.map(w=>w.name).join(' & ') : 'CHÚC MỪNG '+winners[0].name+'!';
    return `<section class="${compact?'results-mobile':'screen-results'}">
      <div class="screen-title"><span class="eyebrow">KẾT QUẢ CHÍNH THỨC</span>
        <h1>${compact?'BẢNG KẾT QUẢ':'KẾT QUẢ BÌNH CHỌN'}</h1>
        <p class="screen-sub">${total} lượt bình chọn hợp lệ · ${app.state.round.kind==='runoff'?'Vòng phụ':'Vòng chính'}</p></div>
      <div class="chart" style="--cols:${cols}">${bars}</div>
      <div class="winner-banner"><small>${winners.length>1?'CẦN VÒNG BÌNH CHỌN PHỤ':'TIẾT MỤC ĐƯỢC YÊU THÍCH NHẤT'}</small>
        <div class="winner-text">${escape(winnerTitle)}</div></div>
      ${winners.length===1?confettiMarkup():''}
    </section>`;
  }
  function confettiMarkup() {
    const colors=['#ffc95d','#f4d79a','#89d8a0','#fff1bd','#509d69'];
    return `<div class="confetti" aria-hidden="true">${Array.from({length:36},(_,i)=>
      `<i style="--x:${(i*31)%101}%;--c:${colors[i%colors.length]};--w:${4+(i%5)*2}px;
      --r:${i*26}deg;--d:${5+i%6}s;--delay:-${(i*7)%11}s"></i>`).join('')}</div>`;
  }
  function screenPage(phase) {
    const ev=app.state.event;
    let content='';
    if(phase==='ready') content=`<div class="screen-main"><div class="screen-ready-symbol">♫</div>
      <h2>ĐÊM NHẠC SẮP BẮT ĐẦU</h2>
      <p>Quét mã QR để truy cập trang bình chọn. Cổng bình chọn sẽ mở khi MC thông báo.</p></div>`;
    else if(phase==='live') content=`<div class="screen-main"><span class="eyebrow">CỔNG BÌNH CHỌN ĐANG MỞ</span>
      <div class="giant-clock" data-timer>${formatTime(remainingMs())}</div>
      <h2>HÃY BÌNH CHỌN CHO TIẾT MỤC BẠN YÊU THÍCH!</h2>
      <p>Kết quả được giữ bí mật cho đến khi hết thời gian.</p></div>`;
    else if(phase==='paused') content=`<div class="screen-main"><div class="screen-ready-symbol">Ⅱ</div>
      <h2>CHƯƠNG TRÌNH TẠM DỪNG</h2><p>Thời gian còn lại: ${formatTime(remainingMs())}</p></div>`;
    else if(phase==='countdown') content=`<div class="screen-main">
      <span class="eyebrow">CỔNG BÌNH CHỌN ĐÃ ĐÓNG</span>
      <h2>CHUẨN BỊ CÔNG BỐ NGƯỜI CHIẾN THẮNG</h2>
      <div class="countdown-num" data-reveal>${secondsUntilReveal()}</div></div>`;
    else content=resultsMarkup(false);
    return shell(`<main class="wrap">
        ${phase==='results'?'':`<header class="screen-title"><span class="eyebrow">${escape(ev.subtitle)}</span>
          <h1>${escape(ev.title)}</h1></header>`}
        <div class="screen-stage">${content}</div>
        <footer class="screen-bottom"><span class="screen-live-indicator">✦ 9 SẠCH · YEAR END PARTY</span>
          ${phase==='results' ? '<span>CẢM ƠN TẤT CẢ CÁC TIẾT MỤC THAM GIA!</span>':
          `<a class="qr-preview" target="_blank" href="${escape(audienceUrl)}">
            <img src="${qrSrc(audienceUrl,150)}" alt="QR truy cập trang bình chọn"/>
            QUÉT QR ĐỂ<br/>BÌNH CHỌN</a>`}
        </footer></main>`,true);
  }
  function loginPage() {
    return shell(`<main class="login-box"><section class="panel">
      <div class="login-top"><div class="brand-symbol">9</div>
        <h1>Trung tâm điều khiển</h1><p>Đăng nhập tài khoản Admin để chuẩn bị thí sinh, quản lý thời gian và điều khiển công bố kết quả.</p></div>
      <form id="login-form"><div class="form-group"><label for="login-email">Email quản trị</label>
        <input id="login-email" class="field" type="email" required autocomplete="username" placeholder="admin@9sach.com.vn"/></div>
        <div class="form-group"><label for="login-password">Mật khẩu</label>
        <input id="login-password" class="field" type="password" required autocomplete="current-password" placeholder="Nhập mật khẩu"/></div>
        <button type="submit" class="btn btn-primary btn-fill">ĐĂNG NHẬP QUẢN TRỊ →</button></form>
      <p class="muted" style="font-size:11px;line-height:1.8;margin:20px 0 0">Tài khoản và phân quyền được quản lý trong Supabase Authentication. Không lưu mật khẩu trên website.</p>
    </section></main>`);
  }
  function adminPage(phase) {
    const s=statusFor(phase), ev=app.state.event, stats=app.stats;
    const lockNames=phase!=='ready' || app.state.round.kind==='runoff';
    const entries=Array.from({length:5},(_,i) =>
      app.state.entries.find(x=>Number(x.slot)===i+1) || null);
    // Khi vào vòng phụ, tên trong phần form chỉ để tham khảo, không ghi vào cấu hình 5 thí sinh.
    const fullNames=app.fullNames || entries.map((x,i)=>x?.name || 'Thí sinh '+(i+1));
    const namesForm=fullNames.map((name,i)=>`<div class="form-group">
      <label for="name-${i}">TIẾT MỤC ${String(i+1).padStart(2,'0')}</label>
      <input class="field" type="text" id="name-${i}" maxlength="80" value="${escape(name)}" ${lockNames?'disabled':''} required/></div>`).join('');
    const statsMarkup=stats ? stats.entries.map(e=>`<div class="stats-row"><span>${escape(e.name)}</span>
      <strong data-stats-id="${escape(e.id)}">${Number(e.votes)}</strong></div>`).join(''):
      '<p class="muted">Đang tải thống kê...</p>';
    const fileBg=backgroundUrl(ev.background_path);
    const qr=qrSrc(audienceUrl,190);
    const controls=[];
    if(phase==='ready') controls.push(['admin_start_round','▶ BẮT ĐẦU 3 PHÚT','btn-primary','full']);
    if(phase==='live') {
      controls.push(['admin_pause_round','Ⅱ Tạm dừng','btn-outline','']);
      controls.push(['admin_close_round','■ Đóng sớm','btn-danger','']);
    }
    if(phase==='paused') {
      controls.push(['admin_resume_round','▶ Tiếp tục','btn-primary','']);
      controls.push(['admin_close_round','■ Đóng & công bố','btn-danger','']);
    }
    if(phase==='results' || phase==='ready') {
      controls.push(['admin_prepare_new_round','↺ Tạo vòng mới (5 thí sinh)','btn-soft','full']);
    }
    if(phase==='results' && outcome().winners.length>1)
      controls.push(['admin_prepare_runoff','⚡ Tạo vòng phụ cho nhóm đồng điểm','btn-primary','full']);
    if(DEMO) controls.push(['demo_seed_votes','+ Tạo phiếu mẫu để thử biểu đồ','btn-outline','full']);
    return shell(`<main class="admin-area wrap">
      <div class="admin-heading"><div><span class="eyebrow">CONTROL ROOM</span>
        <h1>Bảng điều khiển YEP</h1><p>Quản lý thí sinh · Bình chọn trực tiếp · Công bố kết quả</p></div>
        ${DEMO?'<span class="pill">TÀI KHOẢN DEMO</span>':'<button class="btn btn-outline" data-action="logout">Đăng xuất ↗</button>'}</div>
      <div class="admin-grid">
        <div class="panel"><h2>01 / Thông tin chương trình</h2>
          <p class="subtitle">Tên thí sinh và tiêu đề chỉ chỉnh sửa được trước khi bắt đầu. Hình nền có thể cập nhật độc lập.</p>
          <form id="settings-form"><div class="form-group"><label for="event-title">TÊN SỰ KIỆN</label>
            <input id="event-title" class="field" type="text" value="${escape(ev.title)}" maxlength="120" ${lockNames?'disabled':''} required/></div>
          <div class="form-group"><label for="event-subtitle">TÊN CUỘC THI</label>
            <input id="event-subtitle" class="field" type="text" value="${escape(ev.subtitle)}" maxlength="120" ${lockNames?'disabled':''} required/></div>
          <div class="name-fields">${namesForm}</div>
          <button type="submit" class="btn btn-primary btn-fill" ${lockNames?'disabled':''}>✓ LƯU THÔNG TIN THÍ SINH</button></form>
          ${lockNames?`<div class="message">${app.state.round.kind==='runoff'?'Vòng phụ chỉ gồm các thí sinh có số phiếu cao nhất bằng nhau.':'Tên thí sinh đã khóa. Hãy tạo vòng mới để chỉnh sửa.'}</div>`:''}
          <div style="height:25px"></div>
          <h2>02 / Hình nền sân khấu</h2><p class="subtitle">Ảnh JPG, PNG hoặc WebP tối đa 5 MB. Đề xuất ảnh ngang 1920 × 1080 px.</p>
          <div class="bg-preview" ${fileBg?`style="background-image:linear-gradient(90deg,rgba(3,32,23,.1),rgba(3,32,23,.25)),url(&quot;${escape(fileBg)}&quot;)"`:''}>
            ${fileBg?'':'CHƯA CÓ ẢNH NỀN'}</div>
          <label class="file-label" for="background-file">⬆ &nbsp; CHỌN ẢNH NỀN MỚI
            <input id="background-file" type="file" accept="image/png,image/jpeg,image/webp"/></label>
          ${fileBg?'<button class="btn btn-outline" style="margin-top:9px;width:100%" data-action="remove-background">Xóa hình nền</button>':''}
        </div>
        <div style="display:flex;flex-direction:column;gap:17px">
          <section class="panel"><h2>03 / Điều khiển bình chọn</h2>
            <p class="subtitle">Chạy tự động 180 giây trên đồng hồ máy chủ, đếm ngược 3–2–1 và hiển thị kết quả.</p>
            <div class="admin-metric"><span>TRẠNG THÁI</span><strong style="font-size:13px">${s.label}</strong></div>
            <div class="admin-metric"><span>ĐỒNG HỒ</span><strong data-timer>${formatTime(remainingMs())}</strong></div>
            <div class="admin-metric"><span>VÒNG HIỆN TẠI</span><strong style="font-size:13px">${app.state.round.kind==='runoff'?'VÒNG PHỤ':'VÒNG CHÍNH'}</strong></div>
            <div class="admin-controls" style="margin-top:20px">${controls.map(([action,label,cls,full])=>
              `<button class="btn ${cls} ${full}" data-command="${action}">${label}</button>`).join('')}</div>
          </section>
          <section class="panel"><h2>04 / Giám sát phiếu & báo cáo</h2>
            <p class="subtitle">Chỉ Admin nhìn thấy số phiếu khi đang bình chọn. Khách không thể đọc kết quả trước khi công bố.</p>
            <div class="admin-metric"><span>TỔNG SỐ PHIẾU</span><strong data-vote-total>${stats?.total??'—'}</strong></div>
            <div class="stats-list">${statsMarkup}</div>
            <button class="btn btn-soft btn-fill" style="margin-top:18px" data-action="export-csv">⬇ Xuất báo cáo cho Excel (.csv)</button>
          </section>
          <section class="panel"><h2>05 / Mã QR & trình chiếu</h2>
            <p class="subtitle">In QR hoặc chiếu lên màn hình LED để khách truy cập bằng điện thoại.</p>
            <img class="admin-qr" src="${qr}" alt="Mã QR truy cập bình chọn"/>
            <div class="short-link">${escape(audienceUrl)}</div>
            <div class="admin-actions-row"><button class="btn btn-outline" data-action="copy-url">⧉ Sao chép link</button>
              <a href="/screen" target="_blank" class="btn btn-primary">⛶ Mở màn hình LED</a>
              <a href="/" target="_blank" class="btn btn-outline">↗ Xem trang khách</a></div>
          </section>
        </div>
      </div><footer class="footer-note">9 SẠCH YEP · Bảng điều khiển được bảo vệ bằng tài khoản quản trị và phân quyền cơ sở dữ liệu.</footer>
    </main>`);
  }

  function render() {
    if(!SUPABASE_READY) {
      root.innerHTML=`<main class="shell"><div class="wrap" style="padding-top:60px">
        <div class="panel"><h2>Không thể tải thư viện kết nối Supabase</h2>
        <p class="subtitle">Kiểm tra kết nối Internet hoặc file config.js, sau đó tải lại trang.</p></div></div></main>`;
      return;
    }
    if(page==='admin' && (!app.adminChecked || (!DEMO && !app.admin))) {
      root.innerHTML=app.adminChecked ? loginPage() : '<div class="boot"><span class="boot-logo">9</span><p>Đang xác minh quyền truy cập...</p></div>';
      wire();return;
    }
    if(!app.state) {
      root.innerHTML='<div class="boot"><span class="boot-logo">9</span><p>Đang tải dữ liệu chương trình...</p></div>';
      return;
    }
    const phase=getPhase();
    if(phase==='results' && !app.state.results) {
      // RPC không tiết lộ số phiếu cho đến đúng thời điểm; tải mới khi đến mốc công bố.
      if(app.lastRevealFetch!==app.state.round.id) {
        app.lastRevealFetch=app.state.round.id;
        const roundId=app.state.round.id;
        setTimeout(async()=>{
          await loadState({force:true});
          if(app.state?.round?.id===roundId && !app.state.results) {
            app.lastRevealFetch='';
            setTimeout(()=>render(),1200);
          }
        },250+Math.random()*1100);
      }
    }
    app.renderedPhase=phase;
    app.renderRoundId=app.state.round.id;
    root.innerHTML=page==='admin'?adminPage(phase):page==='screen'?screenPage(phase):votePage(phase);
    wire();
  }
  function wire() {
    root.querySelectorAll('[data-vote]').forEach(btn=>btn.addEventListener('click',()=>{
      const candidate=app.state.entries.find(c=>c.id===btn.dataset.vote);
      if(!candidate || getPhase()!=='live' || app.state.has_voted) return;
      app.pending=candidate;showConfirm(candidate);
    }));
    root.querySelectorAll('[data-command]').forEach(btn=>btn.addEventListener('click',()=>{
      void commandClick(btn.dataset.command);
    }));
    root.querySelectorAll('[data-action]').forEach(btn=>btn.addEventListener('click',()=>{
      void actionClick(btn.dataset.action);
    }));
    const login=$('#login-form');
    if(login) login.addEventListener('submit',e=>{e.preventDefault();void loginAdmin();});
    const settings=$('#settings-form');
    if(settings) settings.addEventListener('submit',e=>{e.preventDefault();void saveSettings();});
    const file=$('#background-file');
    if(file) file.addEventListener('change',e=>{void uploadBackground(e.target.files?.[0]);});
  }
  function showConfirm(c) {
    const overlay=document.createElement('div');
    overlay.className='overlay';overlay.id='vote-confirm';overlay.setAttribute('role','dialog');
    overlay.setAttribute('aria-modal','true');
    overlay.innerHTML=`<section class="dialog">
      <div class="dialog-graphic">♥</div><h2>Xác nhận bình chọn</h2>
      <p>Bạn muốn dành phiếu bình chọn duy nhất cho tiết mục</p>
      <h2 style="color:var(--gold)">${escape(c.name)}</h2>
      <p>Sau khi xác nhận, bạn không thể đổi sang tiết mục khác trong vòng này.</p>
      <div class="dialog-actions"><button class="btn btn-outline" style="flex:1" id="cancel-vote">QUAY LẠI</button>
      <button class="btn btn-primary" style="flex:1" id="confirm-vote">XÁC NHẬN →</button></div></section>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#cancel-vote').addEventListener('click',()=>overlay.remove());
    overlay.querySelector('#confirm-vote').addEventListener('click',async()=>{
      const btn=overlay.querySelector('#confirm-vote');btn.disabled=true;btn.textContent='ĐANG GHI NHẬN...';
      try {
        if(!DEMO) await ensureAnonymous();
        await rpc('cast_vote',{p_contestant_id:c.id});
        overlay.remove();notify('Đã ghi nhận phiếu bình chọn. Cảm ơn bạn!');
        await loadState({force:true});
      } catch(err) {notify(err.message||'Không gửi được phiếu',true);btn.disabled=false;btn.textContent='THỬ LẠI';}
    });
    overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});
  }
  function notify(message,error=false) {
    document.querySelector('.toast')?.remove();clearTimeout(toastTimer);
    const el=document.createElement('div');el.className='toast'+(error?' error':'');
    el.textContent=message;document.body.appendChild(el);
    toastTimer=setTimeout(()=>el.remove(),4800);
  }
  function showError(message) {
    if(!app.state) root.innerHTML=shell(`<div class="wrap" style="padding:50px 0"><div class="message">${escape(message)}</div>
      <button class="btn btn-primary" onclick="location.reload()">Thử tải lại trang</button></div>`);
    else notify(message,true);
  }
  async function ensureAnonymous() {
    const {data,error}=await supa.auth.getSession();
    if(error) throw error;
    if(data.session) return;
    const result=await supa.auth.signInAnonymously();
    if(result.error) throw new Error('Không thể tạo phiên bình chọn ẩn danh. Kiểm tra Anonymous Sign-ins: '+result.error.message);
  }
  async function loginAdmin() {
    const btn=$('#login-form button[type="submit"]');btn.disabled=true;btn.textContent='ĐANG XÁC MINH...';
    try {
      const {error}=await supa.auth.signInWithPassword({email:$('#login-email').value.trim(),password:$('#login-password').value});
      if(error) throw error;
      const {data,error:checkError}=await supa.rpc('is_event_admin');
      if(checkError || !data) {await supa.auth.signOut();throw Error('Tài khoản này chưa có quyền Admin');}
      app.admin=true;app.adminChecked=true;
      await loadState({force:true});await loadAdminStats(false);render();
      notify('Đăng nhập quản trị thành công');
    } catch(err) {notify(err.message,true);btn.disabled=false;btn.textContent='ĐĂNG NHẬP QUẢN TRỊ →';}
  }
  async function verifyAdmin() {
    if(DEMO) {app.admin=true;app.adminChecked=true;return;}
    if(!supa) {app.adminChecked=true;return;}
    try {
      const {data:session}=await supa.auth.getSession();
      if(session?.session) {
        const {data}=await supa.rpc('is_event_admin');
        app.admin=!!data;
      }
    } catch(err) {console.warn('Auth:',err);}
    app.adminChecked=true;
  }
  async function saveSettings() {
    if(app.busy) return;
    const title=$('#event-title').value.trim(),subtitle=$('#event-subtitle').value.trim();
    const names=Array.from({length:5},(_,i)=>document.querySelector('#name-'+i).value.trim());
    if(!title||!subtitle||names.some(x=>!x)) return notify('Vui lòng điền đủ thông tin.',true);
    app.busy=true;
    try {
      await rpc('admin_save_details',{p_title:title,p_subtitle:subtitle,p_names:names});
      app.fullNames=names;
      await loadState({force:true});notify('Đã lưu thông tin chương trình và 5 thí sinh.');
    } catch(err) {notify(err.message,true);}finally{app.busy=false;}
  }
  async function uploadBackground(file) {
    if(!file) return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)) return notify('Chỉ hỗ trợ JPG, PNG, WebP.',true);
    if(file.size>5*1024*1024) return notify('Ảnh lớn hơn 5 MB. Vui lòng chọn ảnh nhẹ hơn.',true);
    try {
      if(DEMO) {
        const dataUrl=await resizeImage(file,1400);
        await rpc('admin_set_background',{p_path:dataUrl});
      } else {
        const ext=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg';
        const path=Date.now()+'-'+uuid()+'.'+ext;
        const {error}=await supa.storage.from('stage-backgrounds').upload(path,file,
          {contentType:file.type,upsert:false,cacheControl:'3600'});
        if(error) throw error;
        await rpc('admin_set_background',{p_path:path});
      }
      await loadState({force:true});notify('Hình nền đã được cập nhật trên trang bình chọn và sân khấu.');
    } catch(err) {notify('Không cập nhật được ảnh: '+err.message,true);}
  }
  function resizeImage(file,maxWidth) {
    return new Promise((resolve,reject)=>{
      const img=new Image();const url=URL.createObjectURL(file);
      img.onload=()=>{
        const factor=Math.min(1,maxWidth/img.width),canvas=document.createElement('canvas');
        canvas.width=Math.round(img.width*factor);canvas.height=Math.round(img.height*factor);
        canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
        URL.revokeObjectURL(url);resolve(canvas.toDataURL('image/jpeg',.73));
      };
      img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('Không đọc được ảnh'));};img.src=url;
    });
  }
  async function commandClick(name) {
    if(app.busy) return;
    const prompts={
      admin_start_round:'Bắt đầu 180 giây bình chọn ngay bây giờ?',
      admin_close_round:'Đóng bình chọn sớm và công bố kết quả sau 3 giây?',
      admin_prepare_new_round:'Tạo vòng mới? Phiếu của vòng trước vẫn lưu trong cơ sở dữ liệu nhưng không còn là vòng hiện tại.',
      admin_prepare_runoff:'Tạo vòng phụ chỉ cho các thí sinh đang đồng dẫn đầu?',
      demo_seed_votes:'Tạo phiếu mẫu giả lập để kiểm tra biểu đồ? (Chỉ chế độ demo)'
    };
    if(prompts[name] && !confirm(prompts[name])) return;
    app.busy=true;
    try {
      await rpc(name);
      app.lastRevealFetch='';
      await loadState({force:true});
      await loadAdminStats(false);
      render();notify(name==='admin_start_round'?'Bắt đầu bình chọn!':'Đã cập nhật trạng thái chương trình.');
    } catch(err) {notify(err.message,true);}finally{app.busy=false;}
  }
  function safeCSV(value) {
    let s=String(value??'');
    if(/^[\s]*[=+\-@]/.test(s)) s="'"+s;
    return '"'+s.replace(/"/g,'""')+'"';
  }
  function exportCSV() {
    if(!app.stats) return notify('Chưa có dữ liệu để xuất.',true);
    const rows=[['Sự kiện',app.state.event.title],['Cuộc thi',app.state.event.subtitle],
      ['Loại vòng',app.state.round.kind==='runoff'?'Vòng phụ':'Vòng chính'],
      ['Thời điểm xuất',new Date().toLocaleString('vi-VN')],[],
      ['STT','Thí sinh','Số phiếu','Tỷ lệ (%)']];
    const total=app.stats.total;
    app.stats.entries.forEach((e,i)=>rows.push([i+1,e.name,e.votes,
      total ? (100*e.votes/total).toFixed(2) : '0.00']));
    rows.push([],['TỔNG','',''+total,'100']);
    const csv='\ufeff'+rows.map(r=>r.map(safeCSV).join(',')).join('\r\n');
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);
    link.download='9SACH_YEP_BAO_CAO_'+new Date().toISOString().slice(0,10)+'.csv';
    document.body.appendChild(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),3000);
    notify('Đã xuất báo cáo .csv mở được bằng Microsoft Excel.');
  }
  async function actionClick(action) {
    if(action==='fullscreen') {
      try { if(!document.fullscreenElement) await document.documentElement.requestFullscreen();
        else await document.exitFullscreen(); } catch(err) {notify('Không thể mở toàn màn hình',true);}
    } else if(action==='export-csv') exportCSV();
    else if(action==='copy-url') {
      try {await navigator.clipboard.writeText(audienceUrl);notify('Đã sao chép link bình chọn.');}
      catch(_) {prompt('Sao chép đường dẫn:',audienceUrl);}
    } else if(action==='remove-background') {
      if(!confirm('Xóa hình nền sân khấu hiện tại?')) return;
      try {await rpc('admin_set_background',{p_path:null});await loadState({force:true});notify('Đã xóa hình nền.');}
      catch(err) {notify(err.message,true);}
    } else if(action==='logout') {
      await supa.auth.signOut();app.admin=false;app.adminChecked=true;app.stats=null;render();notify('Đã đăng xuất.');
    }
  }
  function tick() {
    if(!app.state)return;
    const phase=getPhase();
    document.querySelectorAll('[data-timer]').forEach(el=>el.textContent=formatTime(remainingMs()));
    document.querySelectorAll('[data-reveal]').forEach(el=>el.textContent=String(secondsUntilReveal()));
    if(phase!==app.renderedPhase || app.renderRoundId!==app.state.round.id) render();
  }
  function subscribeRealtime() {
    if(DEMO) {
      window.addEventListener('storage',e=>{if(e.key===KEY) void loadState({force:true});});
      return;
    }
    // Không subscribe 'votes': sẽ làm lộ sự kiện bỏ phiếu và không cần thiết.
    const channel=supa.channel('9sach-yep-state')
      .on('postgres_changes',{event:'*',schema:'public',table:'event_settings'},()=>{void loadState();})
      .on('postgres_changes',{event:'*',schema:'public',table:'poll_rounds'},()=>{void loadState();})
      .on('postgres_changes',{event:'*',schema:'public',table:'contestants'},()=>{void loadState();})
      .subscribe();
    window.addEventListener('beforeunload',()=>{void supa.removeChannel(channel);});
  }
  async function boot() {
    if(!SUPABASE_READY){render();return;}
    if(page==='admin') {await verifyAdmin();render();}
    await loadState({force:true});
    if(page==='admin' && app.admin) {await loadAdminStats(false);render();}
    subscribeRealtime();
    // Chỉ tạo phiên Anonymous khi người xem thực sự xác nhận phiếu.
    // Tránh làm cạn hạn mức Auth cho người chỉ vào xem hoặc xem màn hình QR.
    setInterval(tick,200);
    refreshTimer=setInterval(()=>{void loadState();},14000);
    if(page==='admin') setInterval(()=>{void loadAdminStats();},4500);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden) void loadState();});
  }
  void boot();
})();
