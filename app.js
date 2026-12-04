/* ระบบผลวิเคราะห์คุณภาพน้ำ — หน้าเว็บ (GitHub Pages) เรียก API จาก Google Apps Script */
(() => {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const WATER_TYPES = ['น้ำเสีย', 'น้ำประปา', 'น้ำดื่ม', 'น้ำดื่มบรรจุขวด', 'น้ำทะเล', 'น้ำหล่อเย็น', 'อื่นๆ'];
  const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const ROLE_LEVEL = { requester: 1, staff: 2, admin: 3 };
  const ROLE_LABEL = { admin: 'ผู้ดูแลระบบ', staff: 'เจ้าหน้าที่', requester: 'ผู้ขอใช้ข้อมูล' };
  const USER_STATUS = { active: ['ใช้งาน', 'ok'], pending: ['รออนุมัติ', 'warn'], disabled: ['ระงับ', 'gray'] };
  const REPORT_STATUS = { extracting: ['กำลังอ่าน', 'info'], draft: ['รอตรวจทาน', 'warn'], error: ['อ่านไม่สำเร็จ', 'bad'], verified: ['ยืนยันแล้ว', 'ok'] };
  const REQ_STATUS = { pending: ['รอพิจารณา', 'warn'], approved: ['อนุมัติ', 'ok'], rejected: ['ไม่อนุมัติ', 'bad'], expired: ['หมดอายุ', 'gray'] };

  const state = {
    token: localStorage.getItem('wq_token') || '',
    user: JSON.parse(localStorage.getItem('wq_user') || 'null'),
    options: null,
    charts: []
  };

  /* ---------------- ตัวช่วยทั่วไป ---------------- */

  async function api(action, payload = {}) {
    if (!CFG.API_URL || CFG.API_URL.includes('ใส่-')) throw new Error('ยังไม่ได้ตั้งค่า API_URL ในไฟล์ config.js');
    let res;
    try {
      // ส่งแบบ text/plain เพื่อไม่ให้เกิด CORS preflight กับ Apps Script
      res = await fetch(CFG.API_URL, { method: 'POST', body: JSON.stringify({ ...payload, action, token: state.token }) });
    } catch (err) {
      throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต');
    }
    if (!res.ok) throw new Error('เซิร์ฟเวอร์ตอบกลับผิดพลาด (HTTP ' + res.status + ')');
    const out = await res.json();
    if (!out.ok) {
      const msg = String(out.error || 'เกิดข้อผิดพลาด');
      if (msg.startsWith('SESSION_EXPIRED')) {
        clearSession();
        location.hash = '#login';
      }
      throw new Error(msg.replace(/^SESSION_EXPIRED:\s*/, ''));
    }
    return out.data;
  }

  function toast(msg, isError) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.className = 'toast'; }, isError ? 6000 : 3000);
  }

  function badge(map, key) {
    const [label, cls] = map[key] || [key || '-', 'gray'];
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  }

  function resultBadge(s) {
    if (s === 'ผ่าน') return '<span class="badge ok">ผ่าน</span>';
    if (s === 'ไม่ผ่าน') return '<span class="badge bad">ไม่ผ่าน</span>';
    return '<span class="badge gray">-</span>';
  }

  /** '2026-07-20' → '20/07/2569' */
  function fmtDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : (iso || '');
  }

  function fmtDateTime(s) {
    const m = String(s || '').match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/);
    return m ? fmtDate(m[1]) + ' ' + m[2] : (s || '');
  }

  function thaiLongDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${Number(m[3])} ${TH_MONTHS[Number(m[2]) - 1]} ${Number(m[1]) + 543}` : iso;
  }

  function isoToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function isoAddMonths(iso, n) {
    const d = new Date(iso + 'T00:00:00');
    d.setMonth(d.getMonth() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function fmtNum(n) {
    if (n === '' || n === null || n === undefined || isNaN(n)) return '-';
    const v = Number(n);
    return Math.abs(v) >= 100 ? v.toLocaleString('th-TH', { maximumFractionDigits: 1 }) : String(Math.round(v * 100) / 100);
  }

  function setBusy(btn, busy, text) {
    if (!btn) return;
    if (busy) {
      btn.dataset.text = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span> ${esc(text || 'กำลังทำงาน…')}`;
    } else {
      btn.disabled = false;
      if (btn.dataset.text) btn.innerHTML = btn.dataset.text;
    }
  }

  function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+@]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /** ส่งออก CSV (เปิดใน Excel ได้ ภาษาไทยไม่เพี้ยน) และบันทึก log การส่งออก */
  function downloadCSV(filename, cols, rows, logDetail, opts = {}) {
    // preamble = ข้อความกำกับไฟล์ (ผู้ขอ วัตถุประสงค์ ข้อห้ามเผยแพร่) ใส่ไว้บรรทัดแรก ๆ ของไฟล์
    const lines = (opts.preamble || []).map(s => csvCell(s)).concat(opts.preamble ? [''] : [])
      .concat([cols.map(c => csvCell(c[1])).join(',')])
      .concat(rows.map(r => cols.map(c => csvCell(typeof c[0] === 'function' ? c[0](r) : r[c[0]])).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    if (opts.noLog) return; // บันทึกไว้แล้วที่ฝั่งเซิร์ฟเวอร์
    api('logExport', { detail: (logDetail || filename) + ' (' + rows.length + ' แถว)' }).catch(() => {});
  }

  const RESULT_COLS = [
    ['sampling_date', 'วันที่เก็บตัวอย่าง'], ['water_type', 'ประเภทน้ำ'], ['sample_site', 'สถานที่'],
    ['point_name', 'จุดเก็บตัวอย่าง'], ['sample_id', 'Sample ID'], ['report_no', 'Report No.'],
    ['parameter', 'พารามิเตอร์'], ['unit', 'หน่วย'], ['value_text', 'ผลตรวจ'], ['standard_text', 'ค่ามาตรฐาน'],
    ['result_status', 'ผลเทียบมาตรฐาน'], ['method', 'วิธีวิเคราะห์']
  ];

  function waterTypeOptions(selected, withAll) {
    return (withAll ? `<option value="">${esc(withAll)}</option>` : '') +
      WATER_TYPES.map(w => `<option ${w === selected ? 'selected' : ''}>${esc(w)}</option>`).join('');
  }

  async function getOptions(force) {
    if (!state.options || force) state.options = await api('listOptions');
    return state.options;
  }

  function pointOptions(opts, waterType, selected) {
    return '<option value="">ทุกจุด</option>' + opts.points
      .filter(p => !waterType || p.water_type === waterType)
      .map(p => `<option value="${esc(p.point_name)}" ${p.point_name === selected ? 'selected' : ''}>${esc(p.point_name)}${p.sample_site ? ' — ' + esc(p.sample_site) : ''}</option>`)
      .join('');
  }

  /* ---------- เทียบมาตรฐานฝั่งหน้าเว็บ (ตรรกะเดียวกับ Extract.gs) ---------- */

  function parseValue(text) {
    let t = String(text || '').trim();
    if (!t || t === '-' || t === '?') return { num: '', q: '' };
    if (/ไม่พบ|not\s*detected|^n\.?d\.?$/i.test(t)) return { num: '', q: 'ND' };
    t = t.replace(/\(.*?\)/g, '').replace(/[#*]/g, '').replace(/,/g, '').trim();
    let q = '';
    const m0 = t.match(/^(<=|>=|<|>|≤|≥)/);
    if (m0) {
      q = (m0[1] === '>' || m0[1] === '>=' || m0[1] === '≥') ? '>' : '<';
      t = t.slice(m0[1].length).trim();
    }
    const m = t.match(/^-?\d+(?:\.\d+)?/);
    return { num: m ? Number(m[0]) : '', q };
  }

  function parseStandard(text) {
    const t = String(text || '').replace(/[#*]/g, '').replace(/,/g, '').trim();
    const num = s => { const m = String(s).match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
    if (!t || t === '-') return { has: false };
    if (/ไม่พบ|not\s*detected/i.test(t)) return { has: true, nd: true };
    const m = t.match(/(-?\d+(?:\.\d+)?)\s*(?:-|–|ถึง|to)\s*(-?\d+(?:\.\d+)?)/i);
    if (m) return { has: true, min: Number(m[1]), max: Number(m[2]) };
    if (/^(≤|<=|<|ไม่เกิน|ไม่มากกว่า|max)/i.test(t)) return { has: true, max: num(t) };
    if (/^(≥|>=|>|ไม่น้อยกว่า|ไม่ต่ำกว่า|min)/i.test(t)) return { has: true, min: num(t) };
    if (/^-?\d+(?:\.\d+)?$/.test(t)) return { has: true, max: Number(t) };
    return { has: false };
  }

  function evaluate(valueText, standardText) {
    const v = parseValue(valueText), st = parseStandard(standardText);
    if (!st.has) return '-';
    if (st.nd) {
      if (v.q === 'ND' || v.q === '<' || v.num === 0) return 'ผ่าน';
      return v.num === '' ? '-' : 'ไม่ผ่าน';
    }
    if (v.q === 'ND') return 'ผ่าน';
    if (v.num === '') return '-';
    const hasMin = st.min != null, hasMax = st.max != null;
    if (v.q === '<') {
      if (hasMin && v.num <= st.min) return 'ไม่ผ่าน';
      if (hasMax && !hasMin) return v.num <= st.max ? 'ผ่าน' : '-';
      return '-';
    }
    if (v.q === '>') {
      if (hasMax && v.num >= st.max) return 'ไม่ผ่าน';
      if (hasMin && !hasMax) return v.num >= st.min ? 'ผ่าน' : '-';
      return '-';
    }
    if (hasMin && v.num < st.min) return 'ไม่ผ่าน';
    if (hasMax && v.num > st.max) return 'ไม่ผ่าน';
    return 'ผ่าน';
  }

  /* ---------------- เซสชันและเมนู ---------------- */

  function saveSession(token, user) {
    state.token = token;
    state.user = user;
    localStorage.setItem('wq_token', token);
    localStorage.setItem('wq_user', JSON.stringify(user));
  }

  function clearSession() {
    state.token = '';
    state.user = null;
    state.options = null;
    localStorage.removeItem('wq_token');
    localStorage.removeItem('wq_user');
  }

  const can = role => state.user && (ROLE_LEVEL[state.user.role] || 0) >= ROLE_LEVEL[role];

  const PAGES = {
    login: { render: pageLogin, public: true },
    dashboard: { title: 'หน้าหลัก', role: 'requester', nav: true, render: pageDashboard },
    upload: { title: 'นำเข้าผลแล็บ', role: 'staff', nav: true, render: pageUpload },
    reports: { title: 'ไฟล์ผลแล็บ', role: 'staff', nav: true, render: pageReports },
    review: { title: 'ตรวจทานผล', role: 'staff', render: pageReview },
    data: { title: 'ค้นหาข้อมูล', role: 'staff', nav: true, render: pageData },
    summary: { title: 'รายงานสรุป', role: 'admin', nav: true, render: pageSummary },
    requests: { title: 'คำขอใช้ข้อมูล', role: 'requester', nav: true, render: pageRequests },
    users: { title: 'ผู้ใช้งาน', role: 'admin', nav: true, render: pageUsers },
    standards: { title: 'ค่ามาตรฐาน', role: 'admin', nav: true, render: pageStandards },
    audit: { title: 'บันทึกการใช้งาน', role: 'admin', nav: true, render: pageAudit },
    account: { title: 'บัญชีของฉัน', role: 'requester', render: pageAccount }
  };

  function renderChrome(current) {
    $('#appName').textContent = CFG.APP_NAME || 'ระบบผลวิเคราะห์คุณภาพน้ำ';
    $('#orgName').textContent = CFG.ORG_NAME || '';
    document.title = (PAGES[current] && PAGES[current].title ? PAGES[current].title + ' - ' : '') + (CFG.APP_NAME || '');
    if (!state.user) {
      $('#nav').innerHTML = '';
      $('#userbox').innerHTML = '';
      return;
    }
    $('#nav').innerHTML = Object.entries(PAGES)
      .filter(([, p]) => p.nav && can(p.role))
      .map(([k, p]) => `<a href="#${k}" class="${k === current ? 'active' : ''}">${esc(p.title)}</a>`).join('');
    $('#userbox').innerHTML = `<a href="#account" style="color:#fff">${esc(state.user.full_name)}</a>
      <span class="badge info">${esc(ROLE_LABEL[state.user.role])}</span>
      <button class="secondary" id="btnLogout">ออกจากระบบ</button>`;
    $('#btnLogout').onclick = async () => {
      try { await api('logout'); } catch (e) { /* ไม่เป็นไร */ }
      clearSession();
      location.hash = '#login';
    };
  }

  async function route() {
    state.charts.forEach(c => c.destroy());
    state.charts = [];
    const [name, ...args] = (location.hash.replace(/^#/, '') || 'dashboard').split('/');
    let key = PAGES[name] ? name : 'dashboard';
    if (!state.token && !PAGES[key].public) key = 'login';
    if (state.token && key === 'login') key = 'dashboard';
    if (!PAGES[key].public && !can(PAGES[key].role)) key = 'dashboard';
    renderChrome(key);
    const main = $('#main');
    main.innerHTML = '<p class="muted"><span class="spinner"></span> กำลังโหลด…</p>';
    try {
      await PAGES[key].render(main, ...args.map(decodeURIComponent));
    } catch (err) {
      // หมดเวลาการใช้งาน: api() ล้าง session แล้ว → กลับไปหน้าเข้าสู่ระบบ
      // (ถ้า hash เป็น #login อยู่แล้ว hashchange จะไม่เกิด จึงต้องเรียก route() เอง)
      if (!state.token && !PAGES[key].public) {
        if (location.hash === '#login') route();
        return;
      }
      main.innerHTML = `<div class="card"><h2>เกิดข้อผิดพลาด</h2><p>${esc(err.message)}</p>
        <button onclick="location.reload()">ลองใหม่</button></div>`;
    }
  }

  /* ---------------- หน้า: เข้าสู่ระบบ / สมัคร ---------------- */

  function pageLogin(main) {
    main.innerHTML = `
      <div class="auth-wrap">
        <div class="card">
          <h1>เข้าสู่ระบบ</h1>
          <p class="muted small">สำหรับเจ้าหน้าที่และหน่วยงานภายในโรงพยาบาลเท่านั้น ผู้ที่ต้องการขอใช้ข้อมูลผลวิเคราะห์คุณภาพน้ำต้องเข้าสู่ระบบก่อน
            หากยังไม่มีบัญชีให้สมัครด้วยรหัสพนักงานและอีเมลองค์กร แล้วรอผู้ดูแลระบบตรวจสอบและอนุมัติ</p>
          <div class="tabs">
            <button id="tabLogin">เข้าสู่ระบบ</button>
            <button id="tabReg" class="secondary">สมัครใช้งาน</button>
          </div>
          <form id="fLogin" class="form">
            <label>ชื่อผู้ใช้<input name="username" autocomplete="username" required></label>
            <label>รหัสผ่าน<input name="password" type="password" autocomplete="current-password" required></label>
            <button type="submit" style="width:100%">เข้าสู่ระบบ</button>
          </form>
          <form id="fReg" class="form" hidden>
            <label>ชื่อผู้ใช้ (a-z, 0-9)<input name="username" autocomplete="username" required pattern="[a-zA-Z0-9._-]{3,30}"></label>
            <label>รหัสผ่าน (อย่างน้อย 8 ตัว)<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
            <label>ชื่อ-นามสกุล<input name="full_name" required></label>
            <label>รหัสพนักงาน<input name="employee_id" required pattern="[A-Za-z0-9-]{3,20}"></label>
            <label>ฝ่าย/หน่วยงาน<span id="deptBox"><input name="department" required></span></label>
            <label>อีเมลองค์กร (สำหรับแจ้งผลการอนุมัติ)<input name="email" type="email" required></label>
            <p class="small muted" id="emailHint" style="margin:0"></p>
            <button type="submit" style="width:100%">สมัครใช้งาน</button>
          </form>
        </div>
      </div>`;
    const showReg = reg => {
      $('#fLogin').hidden = reg;
      $('#fReg').hidden = !reg;
      $('#tabLogin').className = reg ? 'secondary' : '';
      $('#tabReg').className = reg ? '' : 'secondary';
    };
    $('#tabLogin').onclick = () => showReg(false);
    $('#tabReg').onclick = () => showReg(true);
    // รายชื่อหน่วยงาน/โดเมนอีเมลองค์กร (ตั้งใน Script Properties) — ถ้าโหลดไม่ได้ก็ยังพิมพ์เองได้
    api('registerOptions').then(opt => {
      if (opt.departments && opt.departments.length) {
        $('#deptBox').innerHTML = `<select name="department" required style="width:100%"><option value="">— เลือกหน่วยงาน —</option>
          ${opt.departments.map(d => `<option>${esc(d)}</option>`).join('')}</select>`;
      }
      if (opt.email_domains && opt.email_domains.length) {
        const email = $('#fReg [name=email]');
        email.placeholder = 'name@' + opt.email_domains[0];
        $('#emailHint').textContent = 'ใช้ได้เฉพาะอีเมล @' + opt.email_domains.join(', @');
      }
    }).catch(() => {});
    $('#fLogin').onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector('button');
      setBusy(btn, true, 'กำลังเข้าสู่ระบบ…');
      try {
        const fd = Object.fromEntries(new FormData(e.target));
        const out = await api('login', fd);
        saveSession(out.token, out.user);
        location.hash = '#dashboard';
      } catch (err) {
        toast(err.message, true);
      } finally {
        setBusy(btn, false);
      }
    };
    $('#fReg').onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector('button');
      setBusy(btn, true, 'กำลังสมัคร…');
      try {
        const out = await api('register', Object.fromEntries(new FormData(e.target)));
        toast(out.message);
        e.target.reset();
        showReg(false);
      } catch (err) {
        toast(err.message, true);
      } finally {
        setBusy(btn, false);
      }
    };
  }

  /* ---------------- หน้า: หน้าหลัก ---------------- */

  async function pageDashboard(main) {
    const d = await api('dashboard');
    let html = `<h1>สวัสดี ${esc(state.user.full_name)}</h1>`;
    if (can('staff')) {
      html += `<div class="grid">
        <a class="kpi warn" href="#reports" style="text-decoration:none;color:inherit"><div class="label">ไฟล์รอตรวจทาน</div><div class="value">${d.pending_reports}</div></a>
        <div class="kpi"><div class="label">ไฟล์ผลแล็บทั้งหมด</div><div class="value">${d.total_reports}</div></div>
        <div class="kpi"><div class="label">ค่าผลตรวจที่บันทึกแล้ว</div><div class="value">${Number(d.total_results).toLocaleString()}</div></div>
        <div class="kpi"><div class="label">เก็บตัวอย่างล่าสุด</div><div class="value" style="font-size:20px">${esc(fmtDate(d.last_sampling) || '-')}</div></div>
        ${d.pending_requests !== undefined ? `<a class="kpi warn" href="#requests" style="text-decoration:none;color:inherit"><div class="label">คำขอใช้ข้อมูลรอพิจารณา</div><div class="value">${d.pending_requests}</div></a>` : ''}
        ${d.pending_users !== undefined ? `<a class="kpi warn" href="#users" style="text-decoration:none;color:inherit"><div class="label">ผู้ใช้รออนุมัติ</div><div class="value">${d.pending_users}</div></a>` : ''}
      </div>
      <div class="card" style="margin-top:16px">
        <h2 style="margin-top:0">ผลที่ไม่ผ่านมาตรฐาน (90 วันล่าสุด)</h2>
        ${d.recent_fails.length ? `<div class="table-wrap"><table>
          <tr><th>วันที่เก็บ</th><th>ประเภทน้ำ</th><th>จุดเก็บตัวอย่าง</th><th>พารามิเตอร์</th><th class="num">ผล</th><th>หน่วย</th><th>มาตรฐาน</th><th></th></tr>
          ${d.recent_fails.map(r => `<tr><td>${esc(fmtDate(r.sampling_date))}</td><td>${esc(r.water_type)}</td>
            <td>${esc(r.point_name)}<div class="muted small">${esc(r.sample_site)}</div></td><td>${esc(r.parameter)}</td>
            <td class="num fail">${esc(r.value_text)}</td><td>${esc(r.unit)}</td><td>${esc(r.standard_text)}</td>
            <td><a href="#review/${encodeURIComponent(r.report_id)}">ดูไฟล์</a></td></tr>`).join('')}
        </table></div>` : '<p class="muted">ไม่พบผลที่ไม่ผ่านมาตรฐาน</p>'}
      </div>`;
    } else {
      html += `<div class="card">
        <p>คุณสามารถยื่นคำขอใช้ข้อมูลผลวิเคราะห์คุณภาพน้ำได้ที่เมนู <a href="#requests">คำขอใช้ข้อมูล</a>
        เมื่อผู้ดูแลระบบอนุมัติแล้ว จะดูและดาวน์โหลดข้อมูลได้ตามช่วงเวลาที่ได้รับอนุมัติ</p>
        <p class="muted">คำขอของคุณ: ${d.my_requests} รายการ</p>
        <a class="btn" href="#requests">ยื่นคำขอใช้ข้อมูล</a></div>`;
    }
    main.innerHTML = html;
  }

  /* ---------------- หน้า: นำเข้าผลแล็บ ---------------- */

  function pageUpload(main) {
    main.innerHTML = `
      <h1>นำเข้าผลแล็บ (PDF)</h1>
      <div class="card">
        <label class="dropzone" id="drop">
          <input type="file" id="file" accept="application/pdf,.pdf" multiple hidden>
          <div style="font-size:32px">📄</div>
          <strong>ลากไฟล์ PDF มาวาง หรือคลิกเพื่อเลือกไฟล์</strong>
          <div class="muted small">เลือกได้หลายไฟล์ ระบบจะใช้ AI อ่านค่าจากไฟล์สแกน (ประมาณ 30 วินาที – 2 นาทีต่อไฟล์) แล้วให้คุณตรวจทานก่อนบันทึก</div>
        </label>
        <div id="queue" style="margin-top:12px"></div>
      </div>
      <div class="card small muted">
        <strong>อีกทางหนึ่ง:</strong> สแกนหรือคัดลอกไฟล์ PDF ไปไว้ในโฟลเดอร์ Google Drive
        "<em>Inbox - วางไฟล์สแกนที่นี่</em>" ระบบจะอ่านให้อัตโนมัติทุก 15 นาที แล้วไฟล์จะขึ้นในเมนู
        <a href="#reports">ไฟล์ผลแล็บ</a> สถานะ "รอตรวจทาน"
      </div>`;
    const drop = $('#drop'), input = $('#file');
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', e => {
      e.preventDefault();
      drop.classList.remove('drag');
      handleFiles(Array.from(e.dataTransfer.files));
    });
    input.onchange = () => { handleFiles(Array.from(input.files)); input.value = ''; };
  }

  const readBase64 = file => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(new Error('อ่านไฟล์ไม่สำเร็จ'));
    r.readAsDataURL(file);
  });

  async function handleFiles(files) {
    const queue = $('#queue');
    const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
    if (pdfs.length < files.length) toast('ข้ามไฟล์ที่ไม่ใช่ PDF', true);
    const items = pdfs.map(f => {
      const div = document.createElement('div');
      div.className = 'upload-item';
      div.innerHTML = `<span class="name">${esc(f.name)}</span><span class="st"><span class="badge gray">รอคิว</span></span>`;
      queue.prepend(div);
      return { f, div };
    });
    for (const { f, div } of items) { // ทีละไฟล์ เพื่อไม่ให้ Apps Script ทำงานพร้อมกันเกินโควตา
      const st = $('.st', div);
      try {
        if (f.size > 30 * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน 30 MB');
        st.innerHTML = '<span class="spinner"></span> กำลังอัปโหลดและให้ AI อ่าน…';
        const out = await api('uploadReport', { fileName: f.name, base64: await readBase64(f) });
        const rep = out.report;
        st.innerHTML = `${badge(REPORT_STATUS, rep.status)} ${out.rows.length} ค่า
          <a class="btn" href="#review/${encodeURIComponent(rep.report_id)}">ตรวจทาน</a>`;
        if (rep.note) st.insertAdjacentHTML('beforeend', `<div class="small muted">${esc(rep.note)}</div>`);
      } catch (err) {
        st.innerHTML = `<span class="badge bad">ผิดพลาด</span> <span class="small">${esc(err.message)}</span>`;
      }
    }
  }

  /* ---------------- หน้า: รายการไฟล์ผลแล็บ ---------------- */

  async function pageReports(main, status) {
    const list = await api('listReports', { status: status || '' });
    main.innerHTML = `
      <h1>ไฟล์ผลแล็บ</h1>
      <div class="form no-print" style="margin-bottom:12px">
        <label>สถานะ<select id="fStatus">
          <option value="">ทั้งหมด</option>
          ${Object.entries(REPORT_STATUS).map(([k, v]) => `<option value="${k}" ${k === status ? 'selected' : ''}>${v[0]}</option>`).join('')}
        </select></label>
        <a class="btn" href="#upload">+ นำเข้าไฟล์</a>
      </div>
      <div class="table-wrap"><table>
        <tr><th>นำเข้าเมื่อ</th><th>ไฟล์</th><th>Report No.</th><th>วันที่เก็บตัวอย่าง</th><th>สถานะ</th><th>ผู้นำเข้า / ผู้ยืนยัน</th><th></th></tr>
        ${list.map(r => `<tr>
          <td>${esc(fmtDateTime(r.uploaded_at))}</td>
          <td><a href="${esc(r.file_url)}" target="_blank" rel="noopener">${esc(r.file_name)}</a></td>
          <td class="small">${esc(r.report_nos)}</td>
          <td class="small">${esc(String(r.sampling_dates || '').split(', ').map(fmtDate).join(', '))}</td>
          <td>${badge(REPORT_STATUS, r.status)}${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}</td>
          <td class="small">${esc(r.uploaded_by)}${r.verified_by ? ' / ' + esc(r.verified_by) : ''}</td>
          <td style="white-space:nowrap"><a class="btn secondary" href="#review/${encodeURIComponent(r.report_id)}">${r.status === 'verified' ? 'ดู/แก้ไข' : 'ตรวจทาน'}</a>
            ${can('admin') ? `<button class="danger" data-del="${esc(r.report_id)}" data-name="${esc(r.file_name)}">ลบ</button>` : ''}</td>
        </tr>`).join('') || '<tr><td colspan="7" class="muted">ยังไม่มีไฟล์</td></tr>'}
      </table></div>`;
    $('#fStatus').onchange = e => { location.hash = '#reports' + (e.target.value ? '/' + e.target.value : ''); };
    $$('[data-del]').forEach(b => b.onclick = async () => {
      if (!confirm(`ลบไฟล์ "${b.dataset.name}" และผลตรวจทั้งหมดของไฟล์นี้?\n(ไฟล์ PDF จะถูกย้ายไปถังขยะของ Google Drive)`)) return;
      setBusy(b, true, '');
      try {
        await api('deleteReport', { report_id: b.dataset.del });
        toast('ลบแล้ว');
        route();
      } catch (err) {
        toast(err.message, true);
        setBusy(b, false);
      }
    });
  }

  /* ---------------- หน้า: ตรวจทานผล ---------------- */

  const REVIEW_FIELDS = [
    ['sampling_date', 'วันที่เก็บ (ค.ศ.)', 'w-date'], ['water_type', 'ประเภทน้ำ', ''], ['sample_site', 'สถานที่', 'w-wide'],
    ['point_name', 'จุดเก็บตัวอย่าง', 'w-wide'], ['sample_id', 'Sample ID', ''], ['report_no', 'Report No.', ''],
    ['parameter', 'พารามิเตอร์', 'w-wide'], ['unit', 'หน่วย', ''], ['value_text', 'ผลตรวจ', 'w-val'], ['standard_text', 'มาตรฐาน', 'w-val']
  ];

  async function pageReview(main, reportId) {
    const { report, rows } = await api('getReport', { report_id: reportId });
    const data = rows.map(r => ({ ...r }));

    main.innerHTML = `
      <h1>ตรวจทานผล: ${esc(report.file_name)}</h1>
      <div class="card">
        <div class="actions" style="margin-top:0">
          ${badge(REPORT_STATUS, report.status)}
          <a class="btn secondary" href="${esc(report.file_url)}" target="_blank" rel="noopener">เปิดไฟล์ PDF ต้นฉบับ ↗</a>
          ${report.status !== 'verified' ? '<button class="secondary" id="btnReextract">ให้ AI อ่านใหม่</button>' : ''}
        </div>
        <p class="small muted">ห้องแล็บ: ${esc(report.lab_name || '-')} · นำเข้าโดย ${esc(report.uploaded_by)} เมื่อ ${esc(fmtDateTime(report.uploaded_at))}
          ${report.verified_by ? ` · ยืนยันโดย ${esc(report.verified_by)} เมื่อ ${esc(fmtDateTime(report.verified_at))}` : ''}</p>
        ${report.note ? `<p class="badge warn">${esc(report.note)}</p>` : ''}
        <p class="small">ตรวจค่าที่ AI อ่านได้เทียบกับไฟล์ PDF แก้ไขได้ในตาราง แถวสีเหลือง = AI อ่านไม่ชัด ต้องกรอกเอง
          เมื่อถูกต้องแล้วกด <strong>ยืนยันและบันทึก</strong></p>
      </div>
      <div class="table-wrap"><table class="edit" id="tbl"></table></div>
      <div class="actions">
        <button class="secondary" id="btnAdd">+ เพิ่มแถว</button>
        <button id="btnSave">${report.status === 'verified' ? 'บันทึกการแก้ไข' : 'ยืนยันและบันทึก'}</button>
      </div>`;

    const tbl = $('#tbl');
    function draw() {
      tbl.innerHTML = `<tr><th>#</th>${REVIEW_FIELDS.map(f => `<th>${esc(f[1])}</th>`).join('')}<th>ผล</th><th></th></tr>` +
        data.map((r, i) => {
          const uncertain = !r.value_text || r.value_text.includes('?');
          return `<tr class="${uncertain ? 'uncertain' : ''}"><td class="muted">${i + 1}</td>
            ${REVIEW_FIELDS.map(([k, , cls]) => `<td>${k === 'water_type'
              ? `<select data-i="${i}" data-k="${k}">${waterTypeOptions(r[k])}</select>`
              : `<input class="${cls}" data-i="${i}" data-k="${k}" value="${esc(r[k])}" ${k === 'sampling_date' ? 'placeholder="YYYY-MM-DD"' : ''}>`}</td>`).join('')}
            <td data-status="${i}">${resultBadge(evaluate(r.value_text, r.standard_text))}</td>
            <td><button class="link" data-rm="${i}" title="ลบแถว">ลบ</button></td></tr>`;
        }).join('');
      if (!data.length) tbl.insertAdjacentHTML('beforeend', '<tr><td colspan="13" class="muted">ไม่มีข้อมูล — กด "+ เพิ่มแถว" เพื่อกรอกเอง</td></tr>');
    }
    draw();

    tbl.addEventListener('input', e => {
      const { i, k } = e.target.dataset;
      if (i === undefined) return;
      data[i][k] = e.target.value;
      if (k === 'value_text' || k === 'standard_text') {
        $(`[data-status="${i}"]`, tbl).innerHTML = resultBadge(evaluate(data[i].value_text, data[i].standard_text));
        e.target.closest('tr').classList.toggle('uncertain', !data[i].value_text || data[i].value_text.includes('?'));
      }
    });
    tbl.addEventListener('click', e => {
      const i = e.target.dataset.rm;
      if (i === undefined) return;
      data.splice(Number(i), 1);
      draw();
    });
    $('#btnAdd').onclick = () => {
      const last = data[data.length - 1] || {};
      data.push({
        sampling_date: last.sampling_date || '', water_type: last.water_type || 'น้ำเสีย', sample_site: last.sample_site || '',
        point_name: last.point_name || '', sample_id: last.sample_id || '', report_no: last.report_no || '',
        parameter: '', unit: '', value_text: '', standard_text: '', method: ''
      });
      draw();
    };
    $('#btnSave').onclick = async e => {
      setBusy(e.target, true, 'กำลังบันทึก…');
      try {
        const out = await api('verifyReport', { report_id: reportId, rows: data });
        toast(`บันทึกแล้ว ${out.saved} ค่า` + (out.fails ? ` (ไม่ผ่านมาตรฐาน ${out.fails} ค่า)` : ''));
        state.options = null;
        location.hash = '#reports';
      } catch (err) {
        toast(err.message, true);
        setBusy(e.target, false);
      }
    };
    const re = $('#btnReextract');
    if (re) re.onclick = async () => {
      if (!confirm('ให้ AI อ่านไฟล์นี้ใหม่? ค่าที่แก้ไขไว้ในหน้านี้จะหายไป')) return;
      setBusy(re, true, 'AI กำลังอ่าน…');
      try {
        await api('reextractReport', { report_id: reportId });
        route();
      } catch (err) {
        toast(err.message, true);
        setBusy(re, false);
      }
    };
  }

  /* ---------------- หน้า: ค้นหาข้อมูล ---------------- */

  async function pageData(main) {
    const opts = await getOptions();
    const today = isoToday();
    main.innerHTML = `
      <h1>ค้นหาข้อมูลผลตรวจ</h1>
      <form class="card form no-print" id="fq">
        <label>ตั้งแต่วันที่<input type="date" name="date_from" value="${isoAddMonths(today, -3)}"></label>
        <label>ถึงวันที่<input type="date" name="date_to" value="${today}"></label>
        <label>ประเภทน้ำ<select name="water_type" id="qWater">${waterTypeOptions('', 'ทุกประเภท')}</select></label>
        <label>จุดเก็บตัวอย่าง<select name="point_name" id="qPoint">${pointOptions(opts, '')}</select></label>
        <label>พารามิเตอร์<select name="parameter"><option value="">ทั้งหมด</option>${opts.parameters.map(p => `<option>${esc(p)}</option>`).join('')}</select></label>
        <label>ผลเทียบมาตรฐาน<select name="result_status"><option value="">ทั้งหมด</option><option>ผ่าน</option><option>ไม่ผ่าน</option></select></label>
        <button type="submit">ค้นหา</button>
      </form>
      <div id="qOut"></div>`;
    $('#qWater').onchange = e => { $('#qPoint').innerHTML = pointOptions(opts, e.target.value); };
    $('#fq').onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const btn = e.target.querySelector('button');
      setBusy(btn, true, 'กำลังค้นหา…');
      try {
        const rows = await api('queryResults', f);
        renderResultTable($('#qOut'), rows, `ผลตรวจ_${f.date_from}_${f.date_to}.csv`);
      } catch (err) {
        toast(err.message, true);
      } finally {
        setBusy(btn, false);
      }
    };
  }

  function renderResultTable(el, rows, filename, opts = {}) {
    el.innerHTML = `
      <div class="actions no-print"><span class="muted">พบ ${rows.length.toLocaleString()} แถว</span>
        ${rows.length && !opts.noCsv ? '<button class="secondary" id="btnCsv">ดาวน์โหลด Excel (CSV)</button>' : ''}</div>
      <div class="table-wrap"><table>
        <tr><th>วันที่เก็บ</th><th>ประเภทน้ำ</th><th>จุดเก็บตัวอย่าง</th><th>พารามิเตอร์</th><th class="num">ผลตรวจ</th><th>หน่วย</th><th>มาตรฐาน</th><th>ผล</th></tr>
        ${rows.slice(0, 2000).map(r => `<tr><td>${esc(fmtDate(r.sampling_date))}</td><td>${esc(r.water_type)}</td>
          <td>${esc(r.point_name)}<div class="muted small">${esc(r.sample_site)}</div></td><td>${esc(r.parameter)}</td>
          <td class="num ${r.result_status === 'ไม่ผ่าน' ? 'fail' : ''}">${esc(r.value_text)}</td><td>${esc(r.unit)}</td>
          <td>${esc(r.standard_text)}</td><td>${resultBadge(r.result_status)}</td></tr>`).join('')}
      </table></div>
      ${rows.length > 2000 ? `<p class="muted small">แสดง 2,000 แถวแรก${opts.noCsv ? '' : ' ดาวน์โหลด CSV เพื่อดูทั้งหมด'}</p>` : ''}`;
    const b = $('#btnCsv', el);
    if (b) b.onclick = () => downloadCSV(filename, RESULT_COLS, rows, filename);
  }

  /* ---------------- หน้า: รายงานสรุป (รายเดือน / ไตรมาส / ปี) ---------------- */

  function periodRange(kind, yearBE, sub, fiscal) {
    const Y = yearBE - 543;
    const pad = n => String(n).padStart(2, '0');
    const last = (y, m) => new Date(y, m, 0).getDate();
    const range = (y1, m1, y2, m2) => [`${y1}-${pad(m1)}-01`, `${y2}-${pad(m2)}-${pad(last(y2, m2))}`];
    if (kind === 'month') {
      return { r: range(Y, sub, Y, sub), label: `ประจำเดือน${TH_MONTHS[sub - 1]} พ.ศ. ${yearBE}` };
    }
    if (kind === 'quarter') {
      if (fiscal) {
        const starts = [[Y - 1, 10], [Y, 1], [Y, 4], [Y, 7]][sub - 1];
        return { r: range(starts[0], starts[1], starts[0], starts[1] + 2), label: `ไตรมาสที่ ${sub} ปีงบประมาณ ${yearBE}` };
      }
      return { r: range(Y, sub * 3 - 2, Y, sub * 3), label: `ไตรมาสที่ ${sub} (งวดที่ ${sub}) ปี พ.ศ. ${yearBE}` };
    }
    return fiscal
      ? { r: range(Y - 1, 10, Y, 9), label: `ประจำปีงบประมาณ ${yearBE}` }
      : { r: range(Y, 1, Y, 12), label: `ประจำปี พ.ศ. ${yearBE}` };
  }

  function pageSummary(main) {
    const now = new Date();
    const yBE = now.getFullYear() + 543;
    main.innerHTML = `
      <h1 class="no-print">รายงานสรุปผลวิเคราะห์คุณภาพน้ำ</h1>
      <form class="card form no-print" id="fs">
        <label>รอบรายงาน<select name="kind" id="sKind">
          <option value="month">รายเดือน</option><option value="quarter" selected>รายไตรมาส</option><option value="year">รายปี</option>
        </select></label>
        <label>นับปีแบบ<select name="fiscal"><option value="">ปีปฏิทิน (ม.ค.–ธ.ค.)</option><option value="1">ปีงบประมาณ (ต.ค.–ก.ย.)</option></select></label>
        <label>ปี พ.ศ.<input type="number" name="year" value="${yBE}" min="2560" max="2700" style="width:100px"></label>
        <label id="sMonthL">เดือน<select name="month">${TH_MONTHS.map((m, i) => `<option value="${i + 1}" ${i === now.getMonth() ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
        <label id="sQuarterL">ไตรมาส<select name="quarter">${[1, 2, 3, 4].map(q => `<option value="${q}" ${q === Math.floor(now.getMonth() / 3) + 1 ? 'selected' : ''}>ไตรมาสที่ ${q}</option>`).join('')}</select></label>
        <label>ประเภทน้ำ<select name="water_type">${waterTypeOptions('', 'ทุกประเภท')}</select></label>
        <button type="submit">ออกรายงาน</button>
      </form>
      <div id="sOut"></div>`;
    const sync = () => {
      const k = $('#sKind').value;
      $('#sMonthL').hidden = k !== 'month';
      $('#sQuarterL').hidden = k !== 'quarter';
    };
    $('#sKind').onchange = sync;
    sync();
    $('#fs').onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      const sub = f.kind === 'month' ? Number(f.month) : Number(f.quarter);
      const p = periodRange(f.kind, Number(f.year), sub, !!f.fiscal);
      const btn = e.target.querySelector('button');
      setBusy(btn, true, 'กำลังออกรายงาน…');
      try {
        const out = await api('summary', { date_from: p.r[0], date_to: p.r[1], water_type: f.water_type, label: p.label });
        renderSummary($('#sOut'), out, p.label, f.water_type);
      } catch (err) {
        toast(err.message, true);
      } finally {
        setBusy(btn, false);
      }
    };
  }

  function groupStats(rows) {
    const groups = new Map();
    rows.forEach(r => {
      const key = [r.water_type, r.sample_site, r.point_name, r.parameter, r.unit].join('|');
      if (!groups.has(key)) groups.set(key, { ...r, items: [] });
      groups.get(key).items.push(r);
    });
    return Array.from(groups.values()).map(g => {
      const nums = g.items.filter(r => r.value_num !== '').map(r => ({ v: Number(r.value_num), q: r.qualifier, t: r.value_text }));
      const exact = nums.filter(x => !x.q).map(x => x.v);
      const minItem = nums.reduce((a, b) => (a && a.v <= b.v ? a : b), null);
      const maxItem = nums.reduce((a, b) => (a && a.v >= b.v ? a : b), null);
      return {
        ...g,
        n: g.items.length,
        min: minItem ? (minItem.q ? minItem.q + ' ' : '') + fmtNum(minItem.v) : (g.items.some(r => r.qualifier === 'ND') ? 'ไม่พบ' : '-'),
        max: maxItem ? (maxItem.q ? maxItem.q + ' ' : '') + fmtNum(maxItem.v) : (g.items.some(r => r.qualifier === 'ND') ? 'ไม่พบ' : '-'),
        avg: exact.length ? fmtNum(exact.reduce((a, b) => a + b, 0) / exact.length) : '-',
        fails: g.items.filter(r => r.result_status === 'ไม่ผ่าน').length,
        standard: g.items.map(r => r.standard_text).filter(s => s && s !== '-').pop() || '-'
      };
    }).sort((a, b) => (a.sample_site + '|' + a.point_name).localeCompare(b.sample_site + '|' + b.point_name, 'th'));
  }

  function renderSummary(el, out, label, waterType) {
    const rows = out.rows;
    const stats = groupStats(rows);
    const fails = rows.filter(r => r.result_status === 'ไม่ผ่าน');
    const judged = rows.filter(r => r.result_status === 'ผ่าน' || r.result_status === 'ไม่ผ่าน');
    const samples = new Set(rows.map(r => r.sampling_date + '|' + r.point_name + '|' + r.sample_id)).size;
    const types = WATER_TYPES.filter(w => rows.some(r => r.water_type === w));
    const fname = `รายงานคุณภาพน้ำ_${label.replace(/\s+/g, '_')}`;

    el.innerHTML = `
      <div class="actions no-print">
        <button id="bPrint">พิมพ์ / บันทึกเป็น PDF</button>
        <button class="secondary" id="bCsvSum">ดาวน์โหลดสรุป (CSV)</button>
        <button class="secondary" id="bCsvAll">ดาวน์โหลดข้อมูลทั้งหมด (CSV)</button>
      </div>
      <div class="card">
        <div class="report-head">
          <h1>รายงานผลการตรวจวิเคราะห์คุณภาพน้ำ</h1>
          <div><strong>${esc(label)}</strong>${waterType ? ' · ' + esc(waterType) : ''}</div>
          <div class="muted small">${esc(CFG.ORG_NAME || '')} · ช่วงวันที่ ${esc(thaiLongDate(out.date_from))} – ${esc(thaiLongDate(out.date_to))}</div>
        </div>
        <div class="grid">
          <div class="kpi"><div class="label">จำนวนตัวอย่าง</div><div class="value">${samples}</div></div>
          <div class="kpi"><div class="label">จำนวนค่าที่ตรวจ</div><div class="value">${rows.length}</div></div>
          <div class="kpi ${fails.length ? 'bad' : ''}"><div class="label">ค่าที่ไม่ผ่านมาตรฐาน</div><div class="value">${fails.length}</div></div>
          <div class="kpi"><div class="label">ผ่านเกณฑ์ (เฉพาะค่าที่มีมาตรฐาน)</div><div class="value">${judged.length ? fmtNum((judged.length - fails.length) * 100 / judged.length) + '%' : '-'}</div></div>
        </div>
      </div>
      ${rows.length ? '' : '<div class="card muted">ไม่มีข้อมูลที่ยืนยันแล้วในช่วงเวลานี้</div>'}
      ${types.map((w, ti) => {
        const st = stats.filter(s => s.water_type === w);
        const wRows = rows.filter(r => r.water_type === w);
        const dates = Array.from(new Set(wRows.map(r => r.sampling_date))).sort();
        return `<div class="card">
          <h2 style="margin-top:0">${esc(w)}</h2>
          <h3>สรุปตามจุดเก็บตัวอย่างและพารามิเตอร์</h3>
          <div class="table-wrap"><table>
            <tr><th>จุดเก็บตัวอย่าง</th><th>พารามิเตอร์</th><th>หน่วย</th><th>มาตรฐาน</th><th class="num">จำนวน</th>
              <th class="num">ต่ำสุด</th><th class="num">สูงสุด</th><th class="num">เฉลี่ย</th><th class="num">ไม่ผ่าน</th></tr>
            ${st.map(s => `<tr><td>${esc(s.point_name)}<div class="muted small">${esc(s.sample_site)}</div></td><td>${esc(s.parameter)}</td>
              <td>${esc(s.unit)}</td><td>${esc(s.standard)}</td><td class="num">${s.n}</td><td class="num">${esc(s.min)}</td>
              <td class="num">${esc(s.max)}</td><td class="num">${esc(s.avg)}</td>
              <td class="num ${s.fails ? 'fail' : ''}">${s.fails}</td></tr>`).join('')}
          </table></div>
          <h3>ผลรายครั้ง</h3>
          <div class="table-wrap"><table>
            <tr><th>จุดเก็บตัวอย่าง</th><th>พารามิเตอร์</th><th>หน่วย</th>${dates.map(d => `<th class="num">${esc(fmtDate(d))}</th>`).join('')}<th>มาตรฐาน</th></tr>
            ${st.map(s => `<tr><td>${esc(s.point_name)}</td><td>${esc(s.parameter)}</td><td>${esc(s.unit)}</td>
              ${dates.map(d => {
                const it = s.items.filter(r => r.sampling_date === d);
                return `<td class="num ${it.some(r => r.result_status === 'ไม่ผ่าน') ? 'fail' : ''}">${esc(it.map(r => r.value_text).join(', ') || '')}</td>`;
              }).join('')}<td>${esc(s.standard)}</td></tr>`).join('')}
          </table></div>
          <h3>กราฟแนวโน้ม</h3>
          <div class="form no-print"><label>เลือกพารามิเตอร์<select data-chart="${ti}">
            ${st.filter(s => s.items.some(r => r.value_num !== '')).map((s, si) => `<option value="${si}">${esc(s.point_name)} — ${esc(s.parameter)}</option>`).join('')}
          </select></label></div>
          <div class="chart-box"><canvas id="chart${ti}"></canvas></div>
        </div>`;
      }).join('')}`;

    types.forEach((w, ti) => {
      const st = stats.filter(s => s.water_type === w).filter(s => s.items.some(r => r.value_num !== ''));
      const sel = $(`[data-chart="${ti}"]`, el);
      if (!st.length || !sel) return;
      const draw = () => drawTrend(`chart${ti}`, st[Number(sel.value)], ti);
      sel.onchange = draw;
      draw();
    });

    $('#bPrint').onclick = () => {
      api('logExport', { detail: 'พิมพ์รายงาน ' + label }).catch(() => {});
      window.print();
    };
    $('#bCsvSum').onclick = () => downloadCSV(fname + '_สรุป.csv', [
      ['water_type', 'ประเภทน้ำ'], ['sample_site', 'สถานที่'], ['point_name', 'จุดเก็บตัวอย่าง'], ['parameter', 'พารามิเตอร์'],
      ['unit', 'หน่วย'], ['standard', 'มาตรฐาน'], ['n', 'จำนวนครั้ง'], ['min', 'ต่ำสุด'], ['max', 'สูงสุด'], ['avg', 'เฉลี่ย'],
      ['fails', 'จำนวนครั้งที่ไม่ผ่าน']
    ], stats, 'สรุป ' + label);
    $('#bCsvAll').onclick = () => downloadCSV(fname + '_ข้อมูล.csv', RESULT_COLS, rows, 'ข้อมูล ' + label);
  }

  function drawTrend(canvasId, s, slot) {
    if (!window.Chart) return;
    if (state.charts[slot]) state.charts[slot].destroy();
    const pts = s.items.filter(r => r.value_num !== '').sort((a, b) => a.sampling_date.localeCompare(b.sampling_date));
    const labels = pts.map(r => fmtDate(r.sampling_date));
    const datasets = [{
      label: `${s.parameter} (${s.unit})`,
      data: pts.map(r => Number(r.value_num)),
      borderColor: '#0b6e99', backgroundColor: '#0b6e99', tension: 0.2,
      pointBackgroundColor: pts.map(r => r.result_status === 'ไม่ผ่าน' ? '#b42318' : '#0b6e99'),
      pointRadius: 5
    }];
    const limit = (v, name, color) => datasets.push({
      label: name, data: pts.map(() => v), borderColor: color, borderDash: [6, 4], pointRadius: 0, fill: false
    });
    const mx = pts.map(r => r.limit_max).find(v => v !== '');
    const mn = pts.map(r => r.limit_min).find(v => v !== '');
    if (mx) limit(Number(mx), 'ค่ามาตรฐานสูงสุด ' + mx, '#b42318');
    if (mn) limit(Number(mn), 'ค่ามาตรฐานต่ำสุด ' + mn, '#9a6700');
    state.charts[slot] = new Chart(document.getElementById(canvasId), {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { title: { display: true, text: `${s.point_name} — ${s.parameter}` } },
        scales: { y: { beginAtZero: true, title: { display: true, text: s.unit } } }
      }
    });
  }

  /* ---------------- หน้า: คำขอใช้ข้อมูล ---------------- */

  const DATA_TERMS = 'ข้าพเจ้าจะใช้ข้อมูลตามวัตถุประสงค์ที่แจ้งไว้เท่านั้น จะไม่เผยแพร่ ไม่โพสต์ลงสื่อออนไลน์ และไม่ส่งต่อให้บุคคลหรือหน่วยงานอื่น' +
    'นอกเหนือจากที่ระบุไว้ในคำขอ และรับทราบว่าการเข้าดู ดาวน์โหลด และพิมพ์ข้อมูลทุกครั้งจะถูกบันทึกไว้';

  function requestUseText(r) {
    return r.need_file === 'yes'
      ? `ขอไฟล์ ${esc(r.file_format)} · ส่งต่อให้: ${esc(r.recipient)}`
      : 'ดูบนหน้าจอเท่านั้น';
  }

  async function pageRequests(main, viewId) {
    const isAdmin = can('admin');
    const [list, opts] = await Promise.all([api('listRequests', {}), getOptions()]);
    const today = isoToday();
    const purposeTypes = opts.purpose_types || [];
    main.innerHTML = `
      <h1 class="no-print">คำขอใช้ข้อมูล</h1>
      <div id="reqView"></div>
      <details class="card no-print" ${list.some(r => r.username === state.user.username) ? '' : 'open'}>
        <summary><strong>+ ยื่นคำขอใหม่</strong></summary>
        <form class="form" id="fr" style="margin-top:12px">
          <label>ข้อมูลตั้งแต่วันที่<input type="date" name="date_from" required value="${isoAddMonths(today, -12)}"></label>
          <label>ถึงวันที่<input type="date" name="date_to" required value="${today}"></label>
          <label>ประเภทน้ำ<select name="water_type" id="rWater">${waterTypeOptions('', 'ทุกประเภท')}</select></label>
          <label>จุดเก็บตัวอย่าง<select name="point_name" id="rPoint">${pointOptions(opts, '')}</select></label>
          <label class="wide">ประเภทวัตถุประสงค์<select name="purpose_type" required>
            <option value="">— เลือก —</option>${purposeTypes.map(p => `<option>${esc(p)}</option>`).join('')}</select></label>
          <label class="wide">รายละเอียด: จะนำข้อมูลไปทำอะไร ใช้ในเอกสาร/การประชุมใด
            <textarea name="purpose" required minlength="20"
              placeholder="เช่น ใช้ประกอบรายงานการประเมิน HA หมวดสิ่งแวดล้อม ประจำปี 2569 นำเสนอคณะกรรมการ ENV วันที่ ..."></textarea></label>
          <fieldset class="wide fileq">
            <legend>รูปแบบการใช้ข้อมูล</legend>
            <label class="radio"><input type="radio" name="need_file" value="no" checked> ดูบนหน้าจอเท่านั้น (ไม่ต้องการไฟล์)</label>
            <label class="radio"><input type="radio" name="need_file" value="yes"> ต้องการไฟล์เอกสาร</label>
            <div id="fileBox" class="form" hidden style="margin-top:8px">
              <label>รูปแบบไฟล์<select name="file_format">
                <option value="CSV">Excel (CSV)</option><option value="PDF">PDF (พิมพ์จากหน้าเว็บ)</option></select></label>
              <label style="flex:1 1 320px">ไฟล์จะส่งต่อให้ใคร / หน่วยงานใด
                <input name="recipient" placeholder='เช่น สำนักงานสิ่งแวดล้อมภาคที่ 13 หรือ "ใช้เองภายในหน่วยงาน"'></label>
            </div>
          </fieldset>
          <label class="wide radio agree"><input type="checkbox" name="agree" value="yes" required> ${esc(DATA_TERMS)}</label>
          <button type="submit">ส่งคำขอ</button>
        </form>
      </details>
      <div class="table-wrap no-print"><table>
        <tr><th>เลขที่</th>${isAdmin ? '<th>ผู้ขอ</th>' : ''}<th>ยื่นเมื่อ</th><th>ช่วงข้อมูล</th><th>ประเภทน้ำ / จุด</th><th>วัตถุประสงค์</th><th>สถานะ</th><th></th></tr>
        ${list.map(r => `<tr>
          <td>${esc(r.request_id)}</td>
          ${isAdmin ? `<td>${esc(r.full_name)}<div class="small muted">${esc(r.department)} (${esc(r.username)})</div></td>` : ''}
          <td class="small">${esc(fmtDateTime(r.created_at))}</td>
          <td class="small">${esc(fmtDate(r.date_from))} – ${esc(fmtDate(r.date_to))}</td>
          <td class="small">${esc(r.water_type || 'ทุกประเภท')}${r.point_name ? ' / ' + esc(r.point_name) : ''}</td>
          <td class="small">${r.purpose_type ? `<b>${esc(r.purpose_type)}</b><br>` : ''}${esc(r.purpose)}
            <div class="muted">${requestUseText(r)}</div></td>
          <td>${badge(REQ_STATUS, r.status)}
            ${r.status === 'approved' ? `<div class="small muted">${r.allow_file === 'yes' ? 'อนุญาตไฟล์ ' + esc(r.file_format) : 'ดูบนหน้าจอเท่านั้น'}</div>` : ''}
            ${r.expires_at && r.status === 'approved' ? `<div class="small muted">ใช้ได้ถึง ${esc(fmtDate(r.expires_at))}</div>` : ''}
            ${r.admin_note ? `<div class="small muted">${esc(r.admin_note)}</div>` : ''}</td>
          <td style="white-space:nowrap">
            ${r.status === 'approved' ? `<a class="btn secondary" href="#requests/${encodeURIComponent(r.request_id)}">ดูข้อมูล</a>` : ''}
            ${isAdmin && r.status === 'pending' ? `<button data-approve="${esc(r.request_id)}">อนุมัติ</button>
              <button class="danger" data-reject="${esc(r.request_id)}">ไม่อนุมัติ</button>` : ''}
          </td></tr>`).join('') || `<tr><td colspan="8" class="muted">ยังไม่มีคำขอ</td></tr>`}
      </table></div>`;

    $('#rWater').onchange = e => { $('#rPoint').innerHTML = pointOptions(opts, e.target.value); };
    $$('#fr [name=need_file]').forEach(rb => rb.onchange = () => {
      const want = $('#fr [name=need_file]:checked').value === 'yes';
      $('#fileBox').hidden = !want;
      $('#fr [name=recipient]').required = want;
    });
    $('#fr').onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type=submit]');
      setBusy(btn, true, 'กำลังส่ง…');
      try {
        const out = await api('createRequest', Object.fromEntries(new FormData(e.target)));
        toast('ส่งคำขอ ' + out.request_id + ' แล้ว รอผู้ดูแลระบบพิจารณา');
        route();
      } catch (err) {
        toast(err.message, true);
        setBusy(btn, false);
      }
    };

    // ผู้ดูแลระบบ: อนุมัติผ่านแผงตรวจสอบ (เห็นวัตถุประสงค์/ผู้รับไฟล์ก่อนตัดสินใจ)
    const send = async (payload, btn) => {
      setBusy(btn, true, '');
      try {
        await api('decideRequest', payload);
        toast('บันทึกผลการพิจารณาแล้ว');
        if (location.hash.startsWith('#requests/')) location.hash = '#requests'; else route();
      } catch (err) {
        toast(err.message, true);
        setBusy(btn, false);
      }
    };
    const openApprove = id => {
      const r = list.find(x => x.request_id === id);
      const box = $('#reqView');
      box.innerHTML = `<div class="card no-print">
        <h2 style="margin-top:0">พิจารณาคำขอ ${esc(r.request_id)}</h2>
        <table class="kv">
          <tr><th>ผู้ขอ</th><td>${esc(r.full_name)} · ${esc(r.department)} (${esc(r.username)})</td></tr>
          <tr><th>ขอบเขตข้อมูล</th><td>${esc(fmtDate(r.date_from))} – ${esc(fmtDate(r.date_to))} · ${esc(r.water_type || 'ทุกประเภท')}${r.point_name ? ' / ' + esc(r.point_name) : ''}</td></tr>
          <tr><th>ประเภทวัตถุประสงค์</th><td>${esc(r.purpose_type || '-')}</td></tr>
          <tr><th>รายละเอียด</th><td>${esc(r.purpose)}</td></tr>
          <tr><th>รูปแบบการใช้</th><td>${requestUseText(r)}</td></tr>
          <tr><th>ยอมรับเงื่อนไข</th><td>${r.agreed_at ? esc(fmtDateTime(r.agreed_at)) : '-'}</td></tr>
        </table>
        <form class="form" id="fApprove" style="margin-top:12px">
          <label>เข้าถึงได้ (วัน)<input type="number" name="days" min="1" max="365" value="30" required style="width:110px"></label>
          ${r.need_file === 'yes'
            ? `<label class="radio"><input type="checkbox" name="allow_file" value="yes" checked> อนุญาตให้ดาวน์โหลดไฟล์ ${esc(r.file_format)}</label>`
            : '<span class="muted small">ผู้ขอไม่ได้ขอไฟล์ จะดูได้บนหน้าจอเท่านั้น</span>'}
          <label style="flex:1 1 260px">หมายเหตุถึงผู้ขอ<input name="admin_note"></label>
          <button type="submit">ยืนยันอนุมัติ</button>
          <button type="button" class="secondary" id="btnCancelApprove">ยกเลิก</button>
        </form></div>`;
      box.scrollIntoView({ behavior: 'smooth' });
      $('#btnCancelApprove').onclick = () => { box.innerHTML = ''; };
      $('#fApprove').onsubmit = e => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(e.target));
        send({ request_id: id, status: 'approved', days: Number(fd.days) || 30, allow_file: fd.allow_file || 'no',
          admin_note: fd.admin_note || '' }, e.target.querySelector('button[type=submit]'));
      };
    };
    $$('[data-approve]').forEach(b => b.onclick = () => openApprove(b.dataset.approve));
    $$('[data-reject]').forEach(b => b.onclick = () => {
      const n = prompt('เหตุผลที่ไม่อนุมัติ');
      if (n === null) return;
      send({ request_id: b.dataset.reject, status: 'rejected', admin_note: n }, b);
    });

    if (viewId) {
      const box = $('#reqView');
      box.innerHTML = '<div class="card"><span class="spinner"></span> กำลังโหลดข้อมูล…</div>';
      try {
        const out = await api('getRequestData', { request_id: viewId });
        const r = out.request;
        const fileOk = r.allow_file === 'yes';
        const notice = `ข้อมูลตามคำขอ ${r.request_id} สำหรับ ${r.full_name} (${r.department}) ` +
          `เพื่อ${r.purpose_type ? ' ' + r.purpose_type + ':' : ''} ${r.purpose}` +
          (fileOk ? ` · ส่งต่อได้เฉพาะ: ${r.recipient}` : '') +
          ' — ห้ามเผยแพร่หรือใช้นอกวัตถุประสงค์ที่แจ้งไว้';
        box.innerHTML = `<div class="card">
          <div class="print-only report-head"><h1>ข้อมูลผลวิเคราะห์คุณภาพน้ำ</h1>
            <div>${esc(window.APP_CONFIG.ORG_NAME || '')}</div></div>
          <h2 style="margin-top:0" class="no-print">ข้อมูลตามคำขอ ${esc(r.request_id)}</h2>
          <div class="data-notice">${esc(notice)}</div>
          <p class="small muted">ช่วง ${esc(fmtDate(r.date_from))} – ${esc(fmtDate(r.date_to))} · ${esc(r.water_type || 'ทุกประเภท')}
          ${r.point_name ? ' · ' + esc(r.point_name) : ''} · ใช้ได้ถึง ${esc(fmtDate(r.expires_at))}
          · การเข้าดู ดาวน์โหลด และพิมพ์ทุกครั้งจะถูกบันทึกไว้</p>
          <div class="actions no-print">
            ${fileOk
              ? `<button id="btnReqFile">${r.file_format === 'PDF' ? 'พิมพ์ / บันทึกเป็น PDF' : 'ดาวน์โหลด Excel (CSV)'}</button>`
              : '<span class="badge gray">อนุมัติให้ดูบนหน้าจอเท่านั้น ไม่อนุญาตให้ดาวน์โหลดหรือพิมพ์</span>'}
          </div>
          <p class="print-only small" id="printStamp"></p>
          <div id="reqData" class="${fileOk && r.file_format === 'PDF' ? '' : 'no-print'}"></div>
          ${fileOk && r.file_format === 'PDF' ? '' : '<p class="print-only">ข้อมูลตามคำขอนี้ไม่อนุญาตให้พิมพ์</p>'}
        </div>`;
        renderResultTable($('#reqData'), out.rows, '', { noCsv: true });
        const fb = $('#btnReqFile');
        if (fb) fb.onclick = async () => {
          setBusy(fb, true, 'กำลังตรวจสิทธิ์…');
          try {
            const ok = await api('exportRequest', { request_id: r.request_id, format: r.file_format, rows: out.rows.length });
            const stamp = `ออกโดยระบบเมื่อ ${ok.stamp} · ผู้ขอ ${r.full_name} (${r.username})`;
            if (r.file_format === 'PDF') {
              $('#printStamp').textContent = stamp;
              window.print();
            } else {
              downloadCSV(`ข้อมูลคุณภาพน้ำ_${r.request_id}.csv`, RESULT_COLS, out.rows, '', {
                noLog: true,
                preamble: [notice, stamp, `ช่วงข้อมูล ${r.date_from} ถึง ${r.date_to}`]
              });
            }
          } catch (err) {
            toast(err.message, true);
          } finally {
            setBusy(fb, false);
          }
        };
      } catch (err) {
        box.innerHTML = `<div class="card"><p class="badge bad">${esc(err.message)}</p></div>`;
      }
    }
  }

  /* ---------------- หน้า: ผู้ใช้งาน ---------------- */

  async function pageUsers(main) {
    const users = await api('listUsers');
    users.sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0));
    main.innerHTML = `
      <h1>ผู้ใช้งาน</h1>
      <div class="table-wrap"><table>
        <tr><th>ชื่อผู้ใช้</th><th>ชื่อ-นามสกุล</th><th>รหัสพนักงาน</th><th>ฝ่าย</th><th>อีเมล</th><th>บทบาท</th><th>สถานะ</th><th>เข้าใช้ล่าสุด</th><th></th></tr>
        ${users.map(u => `<tr data-u="${esc(u.username)}">
          <td>${esc(u.username)}</td><td>${esc(u.full_name)}</td><td>${esc(u.employee_id)}</td><td>${esc(u.department)}</td><td class="small">${esc(u.email)}</td>
          <td><select data-k="role">${Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
          <td><select data-k="status">${Object.entries(USER_STATUS).map(([k, v]) => `<option value="${k}" ${k === u.status ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></td>
          <td class="small">${esc(fmtDateTime(u.last_login))}</td>
          <td style="white-space:nowrap"><button data-save>บันทึก</button> <button class="secondary" data-reset>ตั้งรหัสผ่านใหม่</button></td>
        </tr>`).join('')}
      </table></div>
      <div class="card" style="margin-top:16px">
        <h2 style="margin-top:0">เพิ่มผู้ใช้</h2>
        <form class="form" id="fu">
          <label>ชื่อผู้ใช้<input name="username" required pattern="[a-zA-Z0-9._-]{3,30}"></label>
          <label>รหัสผ่านเริ่มต้น<input name="password" type="password" minlength="8" required autocomplete="new-password"></label>
          <label>ชื่อ-นามสกุล<input name="full_name" required></label>
          <label>รหัสพนักงาน<input name="employee_id"></label>
          <label>ฝ่าย<input name="department" required></label>
          <label>อีเมล<input name="email" type="email"></label>
          <label>บทบาท<select name="role">${Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
          <button type="submit">เพิ่มผู้ใช้</button>
        </form>
        <p class="small muted">ก่อนอนุมัติผู้สมัครใหม่ ควรตรวจว่ารหัสพนักงาน ชื่อ และหน่วยงานตรงกับทะเบียนบุคลากรของโรงพยาบาล<br>
          บทบาท: <b>ผู้ขอใช้ข้อมูล</b> ยื่นคำขอและดูข้อมูลที่ได้รับอนุมัติ ·
          <b>เจ้าหน้าที่</b> นำเข้า/ตรวจทานผล ค้นหาข้อมูลทั้งหมด · <b>ผู้ดูแลระบบ</b> ทุกอย่าง รวมถึงอนุมัติคำขอและออกรายงาน</p>
      </div>`;
    $$('[data-save]').forEach(b => b.onclick = async () => {
      const tr = b.closest('tr');
      setBusy(b, true, '');
      try {
        await api('saveUser', { username: tr.dataset.u, role: $('[data-k=role]', tr).value, status: $('[data-k=status]', tr).value });
        toast('บันทึกแล้ว');
      } catch (err) {
        toast(err.message, true);
      } finally {
        setBusy(b, false);
      }
    });
    $$('[data-reset]').forEach(b => b.onclick = async () => {
      const u = b.closest('tr').dataset.u;
      const pw = prompt(`ตั้งรหัสผ่านใหม่ให้ ${u} (อย่างน้อย 8 ตัว)`);
      if (!pw) return;
      try {
        await api('saveUser', { username: u, password: pw });
        toast('ตั้งรหัสผ่านใหม่แล้ว กรุณาแจ้งผู้ใช้');
      } catch (err) {
        toast(err.message, true);
      }
    });
    $('#fu').onsubmit = async e => {
      e.preventDefault();
      try {
        await api('saveUser', Object.fromEntries(new FormData(e.target)));
        toast('เพิ่มผู้ใช้แล้ว');
        route();
      } catch (err) {
        toast(err.message, true);
      }
    };
  }

  /* ---------------- หน้า: ค่ามาตรฐาน ---------------- */

  async function pageStandards(main) {
    const list = await api('listStandards');
    const F = [['parameter', 'พารามิเตอร์'], ['unit', 'หน่วย'], ['standard_text', 'ค่ามาตรฐาน'], ['applies_to', 'ใช้กับจุดที่ชื่อมีคำว่า'], ['reference', 'อ้างอิง']];
    main.innerHTML = `
      <h1>ค่ามาตรฐาน</h1>
      <div class="card small">ระบบใช้ค่ามาตรฐานที่พิมพ์ในรายงานแล็บเป็นหลัก ตารางนี้ใช้เมื่อรายงานไม่ได้ระบุค่ามาตรฐาน
        · รูปแบบที่ใช้ได้: <code>≤ 20</code>, <code>5.5-9.0</code>, <code>≥ 0.2</code>, <code>ไม่พบ</code>
        · ช่อง "ใช้กับจุดที่ชื่อมีคำว่า" คั่นด้วย , เช่น <code>ออก,ทิ้ง</code> = ใช้กับน้ำออกระบบบำบัดเท่านั้น (เว้นว่าง = ทุกจุด)</div>
      <div class="table-wrap"><table class="edit" id="tbl"></table></div>
      <div class="actions"><button class="secondary" id="bAdd">+ เพิ่มแถว</button><button id="bSave">บันทึก</button></div>`;
    const draw = () => {
      $('#tbl').innerHTML = `<tr><th>ประเภทน้ำ</th>${F.map(f => `<th>${f[1]}</th>`).join('')}<th></th></tr>` +
        list.map((s, i) => `<tr><td><select data-i="${i}" data-k="water_type">${waterTypeOptions(s.water_type)}</select></td>
          ${F.map(([k]) => `<td><input data-i="${i}" data-k="${k}" value="${esc(s[k])}"></td>`).join('')}
          <td><button class="link" data-rm="${i}">ลบ</button></td></tr>`).join('');
    };
    draw();
    $('#tbl').addEventListener('input', e => {
      const { i, k } = e.target.dataset;
      if (i !== undefined) list[i][k] = e.target.value;
    });
    $('#tbl').addEventListener('click', e => {
      if (e.target.dataset.rm === undefined) return;
      list.splice(Number(e.target.dataset.rm), 1);
      draw();
    });
    $('#bAdd').onclick = () => { list.push({ water_type: 'น้ำเสีย', parameter: '', unit: '', standard_text: '', applies_to: '', reference: '' }); draw(); };
    $('#bSave').onclick = async e => {
      setBusy(e.target, true, 'กำลังบันทึก…');
      try {
        await api('saveStandards', { standards: list });
        toast('บันทึกค่ามาตรฐานแล้ว (มีผลกับการตรวจทานครั้งถัดไป)');
      } catch (err) {
        toast(err.message, true);
      } finally {
        setBusy(e.target, false);
      }
    };
  }

  /* ---------------- หน้า: บันทึกการใช้งาน ---------------- */

  const AUDIT_LABEL = {
    login: 'เข้าสู่ระบบ', login_failed: 'เข้าสู่ระบบไม่สำเร็จ', logout: 'ออกจากระบบ', register: 'สมัครใช้งาน',
    change_password: 'เปลี่ยนรหัสผ่าน', create_user: 'เพิ่มผู้ใช้', update_user: 'แก้ไขผู้ใช้', ingest: 'นำเข้าไฟล์',
    verify: 'ยืนยันผล', delete_report: 'ลบไฟล์', query: 'ค้นหาข้อมูล', summary: 'ออกรายงาน', save_standards: 'แก้ค่ามาตรฐาน',
    create_request: 'ยื่นคำขอ', decide_request: 'พิจารณาคำขอ', view_request_data: 'ดูข้อมูลตามคำขอ', export: 'ดาวน์โหลด/พิมพ์'
  };

  async function pageAudit(main) {
    const list = await api('listAudit', {});
    main.innerHTML = `
      <h1>บันทึกการใช้งาน</h1>
      <div class="form no-print" style="margin-bottom:12px"><label>ค้นหา<input id="aq" placeholder="ชื่อผู้ใช้ / การกระทำ / รายละเอียด"></label>
        <button class="secondary" id="aCsv">ดาวน์โหลด CSV</button></div>
      <div class="table-wrap"><table id="at"></table></div>`;
    const draw = q => {
      const rows = list.filter(a => !q || JSON.stringify(a).toLowerCase().includes(q.toLowerCase()));
      $('#at').innerHTML = '<tr><th>เวลา</th><th>ผู้ใช้</th><th>การกระทำ</th><th>รายละเอียด</th></tr>' +
        rows.map(a => `<tr><td class="small" style="white-space:nowrap">${esc(fmtDateTime(a.timestamp))}</td><td>${esc(a.username)}</td>
          <td>${esc(AUDIT_LABEL[a.action] || a.action)}</td><td class="small">${esc(a.detail)}</td></tr>`).join('');
    };
    draw('');
    $('#aq').oninput = e => draw(e.target.value);
    $('#aCsv').onclick = () => downloadCSV('บันทึกการใช้งาน.csv',
      [['timestamp', 'เวลา'], ['username', 'ผู้ใช้'], [a => AUDIT_LABEL[a.action] || a.action, 'การกระทำ'], ['detail', 'รายละเอียด']], list);
  }

  /* ---------------- หน้า: บัญชีของฉัน ---------------- */

  function pageAccount(main) {
    const u = state.user;
    main.innerHTML = `
      <h1>บัญชีของฉัน</h1>
      <div class="card"><p>${esc(u.full_name)} (${esc(u.username)}) · ${esc(u.department)} · ${esc(ROLE_LABEL[u.role])}</p></div>
      <div class="card"><h2 style="margin-top:0">เปลี่ยนรหัสผ่าน</h2>
        <form class="form" id="fp">
          <label>รหัสผ่านเดิม<input type="password" name="old_password" required autocomplete="current-password"></label>
          <label>รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)<input type="password" name="new_password" minlength="8" required autocomplete="new-password"></label>
          <label>ยืนยันรหัสผ่านใหม่<input type="password" name="confirm" minlength="8" required autocomplete="new-password"></label>
          <button type="submit">เปลี่ยนรหัสผ่าน</button>
        </form></div>`;
    $('#fp').onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      if (f.new_password !== f.confirm) return toast('รหัสผ่านใหม่ไม่ตรงกัน', true);
      try {
        await api('changePassword', f);
        toast('เปลี่ยนรหัสผ่านแล้ว');
        e.target.reset();
      } catch (err) {
        toast(err.message, true);
      }
    };
  }

  window.addEventListener('hashchange', route);
  route();
})();
