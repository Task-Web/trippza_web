const params = new URLSearchParams(window.location.search);
const trainId = params.get('train');
const fromId = params.get('from') || 'shanghai';
const toId = params.get('to') || 'beijing';
const dateStr = params.get('date') || '2026-03-25';
const seatType = params.get('seat') || 'second_class';
const clientTicketVersion = params.get('tv');
const rtTrainId = params.get('rt_train');
const rtFromId = params.get('rt_from');
const rtToId = params.get('rt_to');
const rtDateStr = params.get('rt_date');
const rtSeatType = params.get('rt_seat');
const rtTv = params.get('rt_tv');
const isRoundTrip = !!rtTrainId;

let trainData = null;
let fullTrainData = null;
let rtTrainData = null;
let passengers = [];
let savedPassengers = []; // from server (in-memory per run)
let selectedVoucher = '';
let seatPreferences = [];

async function init() {
  try {
    const pRes = await fetch('/api/passengers');
    savedPassengers = await pRes.json();
  } catch(e) {}

  const res = await fetch(`/api/trains/search?from=${fromId}&to=${toId}&date=${dateStr}`);
  const data = await res.json();
  trainData = data.trains.find(t => t.id === trainId);
  if (!trainData) { alert('Train not found'); return; }

  const res2 = await fetch(`/api/trains/${trainId}`);
  fullTrainData = await res2.json();
  if (isRoundTrip && rtTrainId) {
    try {
      const rtRes = await fetch(`/api/trains/search?from=${rtFromId}&to=${rtToId}&date=${rtDateStr}`);
      const rtData = await rtRes.json();
      rtTrainData = rtData.trains.find(t => t.id === rtTrainId) || null;
    } catch(e) {}
  }
  if (isRoundTrip) {
    const banner = document.createElement('div');
    banner.style.cssText = 'background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:10px 16px;margin-bottom:12px;font-size:13px;color:#1d4ed8;';
    banner.innerHTML = `<i class="fas fa-exchange-alt"></i> <b>Round trip</b> — After confirming passengers &amp; contact info, you will book both the outbound and return legs.`;
    const summaryCard = document.querySelector('.booking-summary-card') || document.querySelector('.booking-main');
    if (summaryCard) summaryCard.prepend(banner);
  }

  renderPassengers();
  updateSummary();
  updatePrice();
  updateSeatCount();
}

function updateSummary() {
  const d = new Date(dateStr);
  const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  document.getElementById('sum-date').textContent = `${days[d.getDay()]}, ${months[d.getMonth()]} ${d.getDate()}`;
  document.getElementById('sum-depart').textContent = trainData.depart;
  document.getElementById('sum-arrive').textContent = trainData.arrive;
  document.getElementById('sum-from').textContent = trainData.from;
  document.getElementById('sum-to').textContent = trainData.to;
  document.getElementById('sum-train').textContent = trainData.number;
  document.getElementById('sum-dur').textContent = trainData.duration;

  const seatLabels = { second_class: '2nd Class', first_class: '1st Class', business_class: 'Business Class', standing: 'Standing', premium_first: 'Premium First-class' };
  document.getElementById('sum-seat-type').textContent = seatLabels[seatType] || seatType;
}

function updatePrice() {
  if (!trainData) return;
  const seat = trainData.seats[seatType];
  if (!seat) return;
  const paxCount = passengers.length || 0;
  const svcWorry = document.getElementById('svc-worryfree')?.checked ? 7 : 0;
  const svcPriority = document.getElementById('svc-priority')?.checked ? 5 : 0;
  const ticketPrice = seat.price;
  const fee = seat.bookingFee || 0;
  let rtTicketPrice = 0, rtFee = 0;
  if (isRoundTrip && rtTrainData && rtSeatType) {
    const rtSeat = rtTrainData.seats[rtSeatType];
    if (rtSeat) { rtTicketPrice = rtSeat.price; rtFee = rtSeat.bookingFee || 0; }
  }

  const ticketTotal = Math.round((ticketPrice + rtTicketPrice) * paxCount * 100) / 100;
  const feeTotal = Math.round((fee + rtFee) * paxCount * 100) / 100;
  const svcTotal = Math.round((svcWorry + svcPriority) * paxCount * 100) / 100;
  const total = Math.round((ticketTotal + feeTotal + svcTotal) * 100) / 100;

  const paxEl = document.getElementById('price-pax-count');
  if (paxEl) paxEl.textContent = `x${paxCount}`;
  const ticketEl = document.getElementById('price-ticket');
  if (ticketEl) ticketEl.textContent = isRoundTrip ? `US$${ticketTotal.toFixed(2)} (both legs)` : `US$${ticketTotal.toFixed(2)}`;
  const feeEl = document.getElementById('price-fee');
  if (feeEl) feeEl.textContent = `US$${feeTotal.toFixed(2)}`;
  document.getElementById('price-total').textContent = `US$${total.toFixed(2)}`;
}
function toggleSeatPref(btn) {
  const seat = btn.dataset.seat;
  const idx = seatPreferences.indexOf(seat);
  if (idx >= 0) {
    seatPreferences.splice(idx, 1);
    btn.classList.remove('selected');
  } else {
    if (seatPreferences.length >= passengers.length) {
      alert(`You can select up to ${passengers.length} seat preference(s) (one per passenger).`);
      return;
    }
    seatPreferences.push(seat);
    btn.classList.add('selected');
  }
  updateSeatCount();
}

function updateSeatCount() {
  const el = document.getElementById('seat-pax-count');
  if (el) el.innerHTML = `<i class="fas fa-user"></i> ${seatPreferences.length}/${passengers.length}`;
}
function openRouteInfoModal(e) {
  e.preventDefault();
  const body = document.getElementById('route-info-stops');
  if (!body || !fullTrainData || !fullTrainData.stops) return;
  body.innerHTML = '';

  fullTrainData.stops.forEach((s, i) => {
    const isFirst = i === 0;
    const isLast = i === fullTrainData.stops.length - 1;
    const isFrom = s.station === fromId;
    const isTo = s.station === toId;
    const highlight = isFrom || isTo;

    const row = document.createElement('div');
    row.className = 'ri-row' + (highlight ? ' ri-highlight' : '');
    row.innerHTML = `
      <span class="ri-dot ${highlight ? 'ri-dot-active' : ''}"></span>
      <span class="ri-stop-name">
        ${s.stationName}
        <small class="ri-status">On time</small>
      </span>
      <span class="ri-arr">${s.arrive || ''}</span>
      <span class="ri-dep">${s.depart || ''}</span>
    `;
    body.appendChild(row);
  });

  document.getElementById('route-info-modal').style.display = 'flex';
}

function closeRouteInfoModal() {
  document.getElementById('route-info-modal').style.display = 'none';
}
function renderPassengers() {
  const list = document.getElementById('passengers-list');
  list.innerHTML = '';
  passengers.forEach((p, i) => {
    const name = ((p.firstName || '') + ' ' + (p.lastName || '')).trim() || `Passenger ${i+1}`;
    const idLabel = p.idType === 'passport' ? 'Passport' : p.idType === 'id_card' ? 'ID Card' : 'ID';
    const idDisplay = p.idNumber ? p.idNumber : '*****';
    const block = document.createElement('div');
    block.className = 'passenger-block';
    block.innerHTML = `
      <div class="passenger-tab-row">
        <button class="passenger-tab active">${name}</button>
      </div>
      <div class="passenger-name-row">
        <span class="pname">${name}</span>
        <span class="pid">${idLabel} ${idDisplay}</span>
        <span style="flex:1;"></span>
        ${i > 0 ? `<button class="remove-passenger" onclick="removePassenger(${i})" title="Remove"><i class="fas fa-trash-alt"></i></button>` : ''}
      </div>
    `;
    list.appendChild(block);
  });
  updatePrice();
  seatPreferences = [];
  document.querySelectorAll('.seat-pref-btn').forEach(b => b.classList.remove('selected'));
  updateSeatCount();
}

function removePassenger(idx) {
  passengers.splice(idx, 1);
  renderPassengers();
}
function addPassenger() {
  openPassengerListModal();
}

function openPassengerListModal() {
  const body = document.getElementById('pax-list-body');
  const allPax = [...savedPassengers];
  for (const p of passengers) {
    if (p.idNumber && !allPax.find(sp => sp.idNumber === p.idNumber)) {
      allPax.push(p);
    }
  }
  let html = '';
  if (allPax.length === 0) {
    html = '<p style="color:#888;text-align:center;padding:30px;">No saved passengers. Click "Add a passenger" to add one.</p>';
  } else {
    allPax.forEach((p, i) => {
      const name = ((p.firstName || '') + ' ' + (p.lastName || '')).trim() || 'Unnamed';
      const idLabel = p.idType === 'passport' ? 'Passport' : p.idType === 'id_card' ? 'ID Card' : 'ID';
      const isSelected = passengers.some(cp => cp.idNumber && cp.idNumber === p.idNumber);
      html += `
        <div class="pax-list-item" style="display:flex;align-items:center;gap:12px;padding:14px 8px;border-bottom:1px solid #f0f0f0;cursor:pointer;" onclick="togglePaxSelection(this,${i})">
          <div style="flex:1;">
            <div style="font-size:14px;font-weight:600;">${name} <i class="fas fa-pen" style="font-size:10px;color:#888;cursor:pointer;" onclick="event.stopPropagation();editSavedPassenger(${i})"></i></div>
            <div style="font-size:12px;color:#888;">Adult</div>
            <div style="font-size:12px;color:#888;">${idLabel} ${p.idNumber || ''}</div>
          </div>
          <input type="checkbox" class="pax-check" data-idx="${i}" ${isSelected ? 'checked' : ''} onclick="onPaxCheckboxClick(event)" style="width:18px;height:18px;accent-color:#2563eb;cursor:pointer;">
        </div>
      `;
    });
  }
  body.innerHTML = html;
  body._allPax = allPax;
  document.getElementById('passenger-list-modal').style.display = 'flex';
}

function closePassengerListModal() {
  document.getElementById('passenger-list-modal').style.display = 'none';
}

function togglePaxSelection(el, idx) {
  const cb = el.querySelector('.pax-check');
  cb.checked = !cb.checked;
}

function onPaxCheckboxClick(e) {
  e.stopPropagation();
}

function confirmPassengerSelection() {
  const body = document.getElementById('pax-list-body');
  const allPax = body._allPax || [];
  const checks = body.querySelectorAll('.pax-check');
  const selected = [];
  checks.forEach(cb => {
    if (cb.checked) {
      const i = parseInt(cb.dataset.idx);
      if (allPax[i]) selected.push({ ...allPax[i] });
    }
  });
  if (selected.length === 0) {
    alert('Please select at least one passenger.');
    return;
  }
  passengers = selected;
  closePassengerListModal();
  renderPassengers();
}

function editSavedPassenger(idx) {
  const body = document.getElementById('pax-list-body');
  const allPax = body._allPax || [];
  const p = allPax[idx];
  if (!p) return;
  closePassengerListModal();
  openAddPassengerModalWith(p);
}
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dpState = { expiry: { month: 0, day: 1, year: 2026 }, dob: { month: 0, day: 1, year: 1990 } };

function toggleDatePicker(field) {
  const dd = document.getElementById('dp-' + field);
  if (dd.style.display === 'none') { renderDatePicker(field); dd.style.display = 'block'; }
  else { dd.style.display = 'none'; }
}

function renderDatePicker(field) {
  const s = dpState[field];
  const daysInMonth = new Date(s.year, s.month + 1, 0).getDate();
  if (s.day > daysInMonth) s.day = daysInMonth;

  const monthItems = MONTHS.map((m, i) => `<div class="dp-item${i === s.month ? ' selected' : ''}" onclick="dpSelect('${field}','month',${i})">${m}</div>`).join('');

  const dayNums = [];
  for (let d = 1; d <= daysInMonth; d++) dayNums.push(d);
  const dayItems = dayNums.map(d => `<div class="dp-item${d === s.day ? ' selected' : ''}" onclick="dpSelect('${field}','day',${d})">${d}</div>`).join('');

  const yearStart = field === 'dob' ? 1940 : 2026;
  const yearEnd = field === 'dob' ? 2026 : 2040;
  const years = [];
  for (let y = yearStart; y <= yearEnd; y++) years.push(y);
  const yearItems = years.map(y => `<div class="dp-item${y === s.year ? ' selected' : ''}" onclick="dpSelect('${field}','year',${y})">${y}</div>`).join('');

  document.getElementById('dp-' + field).innerHTML = `
    <div class="dp-columns">
      <div class="dp-col dp-col-month"><div class="dp-col-header">Month</div><div class="dp-scroll">${monthItems}</div></div>
      <div class="dp-col dp-col-day"><div class="dp-col-header">Day</div><div class="dp-grid">${dayItems}</div></div>
      <div class="dp-col dp-col-year"><div class="dp-col-header">Year</div><div class="dp-scroll">${yearItems}</div></div>
    </div>
    <div class="dp-footer"><button class="dp-done-btn" onclick="dpDone('${field}')">Done</button></div>`;
  setTimeout(() => {
    const dd = document.getElementById('dp-' + field);
    dd.querySelectorAll('.dp-scroll .dp-item.selected, .dp-grid .dp-item.selected').forEach(el => el.scrollIntoView({ block: 'center' }));
  }, 50);
}

function dpSelect(field, part, val) {
  dpState[field][part] = val;
  renderDatePicker(field);
}

function dpDone(field) {
  const s = dpState[field];
  const iso = `${s.year}-${String(s.month + 1).padStart(2, '0')}-${String(s.day).padStart(2, '0')}`;
  document.getElementById('modal-' + field + '-val').value = iso;
  const textEl = document.getElementById('modal-' + field + '-text');
  textEl.textContent = `${MONTHS[s.month]} ${s.day}, ${s.year}`;
  textEl.classList.remove('dp-placeholder');
  textEl.style.color = '#333';
  document.getElementById('dp-' + field).style.display = 'none';
}

function setModalDate(field, iso) {
  const textEl = document.getElementById('modal-' + field + '-text');
  const hiddenEl = document.getElementById('modal-' + field + '-val');
  if (iso) {
    const [y, m, d] = iso.split('-').map(Number);
    dpState[field] = { month: m - 1, day: d, year: y };
    textEl.textContent = `${MONTHS[m - 1]} ${d}, ${y}`;
    textEl.classList.remove('dp-placeholder');
    textEl.style.color = '#333';
    hiddenEl.value = iso;
  } else {
    textEl.textContent = field === 'expiry' ? 'Expiration date' : 'Date of birth';
    textEl.classList.add('dp-placeholder');
    textEl.style.color = '';
    hiddenEl.value = '';
    dpState[field] = field === 'dob' ? { month: 0, day: 1, year: 1990 } : { month: 0, day: 1, year: 2026 };
  }
}
let editingPassengerIdNumber = null;

function openAddPassengerModal() {
  editingPassengerIdNumber = null;
  document.getElementById('modal-id-type').value = 'passport';
  document.getElementById('modal-id-number').value = '';
  document.getElementById('modal-firstname').value = '';
  document.getElementById('modal-lastname').value = '';
  document.getElementById('modal-country').value = '';
  setModalDate('expiry','');
  setModalDate('dob','');
  document.getElementById('passenger-edit-modal').style.display = 'flex';
}

function openAddPassengerModalWith(p) {
  editingPassengerIdNumber = p.idNumber || null;
  document.getElementById('modal-id-type').value = p.idType || 'passport';
  document.getElementById('modal-id-number').value = p.idNumber || '';
  document.getElementById('modal-firstname').value = p.firstName || '';
  document.getElementById('modal-lastname').value = p.lastName || '';
  document.getElementById('modal-country').value = p.country || '';
  setModalDate('expiry', p.expiry || '');
  setModalDate('dob', p.dob || '');
  document.getElementById('passenger-edit-modal').style.display = 'flex';
}

function closeAddPassengerModal() {
  document.getElementById('passenger-edit-modal').style.display = 'none';
}

async function confirmAddPassenger() {
  const firstName = document.getElementById('modal-firstname').value.trim();
  const lastName = document.getElementById('modal-lastname').value.trim();
  const idType = document.getElementById('modal-id-type').value;
  const idNumber = document.getElementById('modal-id-number').value.trim();
  const country = document.getElementById('modal-country').value.trim();
  const expiry = document.getElementById('modal-expiry-val').value;
  const dob = document.getElementById('modal-dob-val').value;

  if (!firstName) { alert('Please enter first name.'); return; }
  if (!idNumber) { alert('Please enter ID number.'); return; }
  if (!country) { alert('Please enter country or region.'); return; }
  if (!expiry) { alert('Please enter expiration date.'); return; }
  if (!dob) { alert('Please enter date of birth.'); return; }

  const pData = { firstName, lastName, idType, idNumber, country, expiry, dob };
  try {
    const res = await fetch('/api/passengers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pData)
    });
    const data = await res.json();
    if (data.passengers) savedPassengers = data.passengers;
  } catch(e) {}
  const existIdx = passengers.findIndex(p => p.idNumber === idNumber);
  if (existIdx >= 0) {
    passengers[existIdx] = pData;
  } else {
    passengers.push(pData);
  }

  closeAddPassengerModal();
  renderPassengers();
  openPassengerListModal();
}

function applyPromo() {
  const code = document.getElementById('promo-code').value.trim();
  if (code) {
    selectedVoucher = code;
    alert('Promo code applied: ' + code);
  }
}
document.getElementById('svc-worryfree').addEventListener('change', updatePrice);
document.getElementById('svc-priority').addEventListener('change', updatePrice);

async function proceedToPayment() {
  const contactName = document.getElementById('contact-name').value.trim();
  const contactEmail = document.getElementById('contact-email').value.trim();
  if (!contactName) { alert('Please enter contact name.'); return; }
  if (!contactEmail) { alert('Please enter contact email.'); return; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contactEmail)) { alert('Please enter a valid email address.'); return; }
  if (passengers.length === 0) { alert('Please add at least one passenger.'); return; }
  const proceedBtn = document.querySelector('.proceed-btn') || document.querySelector('[onclick*="proceedToPayment"]');
  const origBtnText = proceedBtn ? proceedBtn.innerHTML : null;
  if (proceedBtn) { proceedBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Booking...'; proceedBtn.disabled = true; }

  const restoreBtn = () => { if (proceedBtn && origBtnText) { proceedBtn.innerHTML = origBtnText; proceedBtn.disabled = false; } };

  for (let i = 0; i < passengers.length; i++) {
    const p = passengers[i];
    if (!p.firstName) { alert(`Please fill in passenger ${i+1} name`); return; }
    if (!p.idNumber) { alert(`Please fill in passenger ${i+1} ID number`); return; }
  }

  const body = {
    trainId,
    from: fromId,
    to: toId,
    date: dateStr,
    seatType,
    clientTicketVersion: clientTicketVersion !== null ? Number(clientTicketVersion) : null,
    seatPreferences,
    passengers: passengers.map(p => ({
      firstName: p.firstName,
      lastName: p.lastName || '',
      idType: p.idType,
      idNumber: p.idNumber
    })),
    contact: {
      name: contactName,
      email: contactEmail,
      phone: document.getElementById('contact-phone').value,
      phoneCode: document.getElementById('phone-code').value
    },
    promoCode: selectedVoucher,
    services: {
      worryFree: document.getElementById('svc-worryfree').checked,
      priorityBoarding: document.getElementById('svc-priority').checked
    }
  };

  const res = await fetch('/api/book', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  const data = await res.json();

  if (data.success) {
    if (isRoundTrip) {
      const rtBody = {
        trainId: rtTrainId,
        from: rtFromId,
        to: rtToId,
        date: rtDateStr,
        seatType: rtSeatType,
        clientTicketVersion: rtTv !== null ? Number(rtTv) : null,
        passengers: body.passengers,
        contact: body.contact,
        promoCode: body.promoCode,
        services: body.services
      };
      const rtRes = await fetch('/api/book', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(rtBody) });
      const rtData = await rtRes.json();
      if (rtData.success) {
        window.location.href = `/payment.html?bookingId=${data.booking.id}&rtBookingId=${rtData.booking.id}`;
      } else if (rtData.error === 'stale') {
        restoreBtn();
        alert('Return leg: ' + (rtData.message || 'Ticket info expired. Please search again.'));
        window.location.href = `/search.html?from=${fromId}&to=${toId}&date=${dateStr}`;
      } else {
        restoreBtn();
        alert('Return leg booking failed: ' + (rtData.error || 'Unknown error'));
      }
    } else {
      window.location.href = `/payment.html?bookingId=${data.booking.id}`;
    }
  } else if (data.error === 'stale') {
    const msg = data.message || 'The ticket information has expired. Please refresh the page and try again.';
    alert(msg);
    window.location.href = `/search.html?from=${fromId}&to=${toId}&date=${dateStr}`;
  } else {
    alert('Booking failed: ' + (data.error || 'Unknown error'));
  }
}

init();
