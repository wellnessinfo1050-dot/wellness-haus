const dialog=document.querySelector('#bookingDialog');
const stepEls=[...document.querySelectorAll('.booking-step')];
const dots=[...document.querySelectorAll('.steps span')];
const serviceButtons = [...document.querySelectorAll('.select-list button')];
const duration = document.querySelector('#duration');
const targetedScraping = document.querySelector('#targetedScraping');
const scrapingNotes = document.querySelector('#scrapingNotes');
let selectedService = 'Swedish';

function selectService(button) {
  const previousDuration = selectedService === button.dataset.value ? duration.value : '';
  selectedService = button.dataset.value;
  serviceButtons.forEach(choice => choice.classList.toggle('selected', choice === button));
  duration.replaceChildren(...button.dataset.rates.split(',').map(rate => {
    const [minutes, price] = rate.split(':');
    const option = new Option(`${minutes} min · $${price}`, minutes);
    option.dataset.price = price;
    return option;
  }));
  if (previousDuration) duration.value = previousDuration;
}

function syncScrapingNotes() {
  document.querySelector('#scrapingNotesField').hidden = !targetedScraping.checked;
  scrapingNotes.disabled = !targetedScraping.checked;
}
targetedScraping.addEventListener('change', syncScrapingNotes);
function showStep(n){stepEls.forEach(s=>s.classList.toggle('active',Number(s.dataset.step)===n));dots.forEach((d,i)=>d.classList.toggle('active',i<n));}
function setBookingMode(){const isConsultation=selectedService==='Consultation';document.querySelector('.mobile-booking').hidden=isConsultation;document.querySelector('.consultation-booking').hidden=!isConsultation;document.querySelector('#detailsHeading').textContent=isConsultation?'Book your consultation.':'Personalize your care.';document.querySelector('#reviewButton').innerHTML=isConsultation?'Review $20 consultation <span>→</span>':'Review appointment <span>→</span>';}
function openBooking(service = 'Swedish') {
  const isConsultation = service === 'Consultation';
  if (isConsultation) {
    selectedService = service;
    document.querySelectorAll('.add-ons input').forEach(input => input.checked = false);
  } else {
    selectService(serviceButtons.find(button => button.dataset.value === service));
  }
  setBookingMode();
  syncScrapingNotes();
  restoreDraft();
  renderAvailability();
  showStep(isConsultation ? 2 : 1);
  dialog.showModal();
}
document.querySelectorAll('.open-booking').forEach(b=>b.addEventListener('click',()=>openBooking()));
document.querySelectorAll('.choose-service').forEach(b=>b.addEventListener('click',()=>openBooking(b.dataset.service||b.closest('[data-service]')?.dataset.service)));
document.querySelectorAll('.book-consultation').forEach(b=>b.addEventListener('click',()=>openBooking('Consultation')));
document.querySelector('.close').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
serviceButtons.forEach(button => button.addEventListener('click', () => {
  selectService(button);
  setBookingMode();
  syncScrapingNotes();
  renderAvailability();
  showStep(2);
}));
const draftFields=['address','date','time','firstName','lastName','email','phone'];
function saveDraft(){const draft=Object.fromEntries(draftFields.map(id=>[id,document.querySelector('#'+id)?.value||'']));try{localStorage.setItem('wellnessHausBookingDraft',JSON.stringify(draft));}catch{}}
function restoreDraft(){try{const draft=JSON.parse(localStorage.getItem('wellnessHausBookingDraft')||'{}');draftFields.forEach(id=>{const el=document.querySelector('#'+id);if(el&&draft[id])el.value=draft[id];});syncAvailabilityUI();}catch{}}
draftFields.forEach(id=>document.querySelector('#'+id)?.addEventListener('input',saveDraft));
document.querySelector('.next').addEventListener('click',()=>{const isConsultation=selectedService==='Consultation';const address=document.querySelector('#address').value.trim();const firstName=document.querySelector('#firstName').value.trim();const email=document.querySelector('#email').value.trim();const phone=document.querySelector('#phone').value.trim();const date=document.querySelector('#date').value;const time=document.querySelector('#time').value;if(!isConsultation&&!address){document.querySelector('#address').focus();return}if(!selectedOpening()){renderAvailability();document.querySelector('#availabilityDates button')?.focus();return}if(!firstName){document.querySelector('#firstName').focus();return}if(!email){document.querySelector('#email').focus();return}if(!phone){document.querySelector('#phone').focus();return}saveDraft();const addons=isConsultation?[]:[...document.querySelectorAll('.add-ons input:checked')];const addonTotal=addons.reduce((sum,input)=>sum+Number(input.dataset.price),0);const total=(isConsultation?20:Number(duration.selectedOptions[0].dataset.price))+addonTotal;const meeting=document.querySelector('input[name="meeting"]:checked')?.value||'Phone call';document.querySelector('#summaryService').textContent=isConsultation?'Pre-booking Consultation':`${selectedService} · ${duration.value} min`;
const area = !isConsultation && targetedScraping.checked ? scrapingNotes.value.trim() : '';
document.querySelector('#summaryScrapingRow').hidden = !area;
document.querySelector('#summaryScraping').textContent = area;document.querySelector('#summaryAddonsRow').hidden=isConsultation;document.querySelector('.mobile-summary').hidden=isConsultation;document.querySelector('#summaryAddons').textContent=addons.length?addons.map(input=>input.value).join(', '):'None';document.querySelector('#summaryWhen').textContent=`${new Date(date+'T12:00:00').toLocaleDateString('en-US',{month:'long',day:'numeric'})} · ${time}`;document.querySelector('#summaryLocationLabel').textContent=isConsultation?'Meeting':'Location';document.querySelector('#summaryLocation').textContent=isConsultation?meeting:address;document.querySelector('#summaryClient').textContent=`${firstName} · ${email}`;const deposit=isConsultation?20:Math.min(25,Math.round(total*.3));document.querySelector('#deposit').textContent=isConsultation?'$20 booking':'$'+deposit+' deposit';document.querySelector('#balanceRow').hidden=isConsultation;document.querySelector('#balance').textContent=`$${total-deposit} balance`;document.querySelector('#confirmButton').innerHTML=isConsultation?'Confirm $20 consultation <span>↗</span>':'Confirm demo booking <span>↗</span>';showStep(3)});
document.querySelectorAll('.back').forEach((b,i)=>b.addEventListener('click',()=>showStep(i===0?1:2)));
document.querySelector('.confirm').addEventListener('click',()=>{const opening=selectedOpening();if(!opening){renderAvailability();showStep(2);return}reserveDemoOpening(opening);document.querySelector('#time').value='';saveDraft();renderAvailability();showStep(4)});
document.querySelector('.close-success').addEventListener('click',()=>dialog.close());
const weeklyHours = {5: [18 * 60, 21 * 60], 6: [10 * 60, 17 * 60], 0: [16 * 60, 18 * 60]};
const atlantaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});
const atlantaOffset = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', timeZoneName: 'longOffset',
});
const timeLabel = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit'});
const dayLabel = new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', weekday: 'long'});
const minute = 60_000;
const travelBuffer = 60 * minute;
const bookingNotice = 24 * 60 * minute;
const demoReservationsKey = 'wellnessHausDemoReservations';
let availability = [];
let demoReservations = [];

function reservationList() {
  try {
    const saved = JSON.parse(localStorage.getItem(demoReservationsKey) || '[]');
    if (Array.isArray(saved)) return saved;
  } catch {}
  return demoReservations;
}

function buildAvailability(length, now = Date.now()) {
  const parts = Object.fromEntries(atlantaDate.formatToParts(now).map(({type, value}) => [type, value]));
  const today = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  const reservations = reservationList();
  const dates = [];
  for (let offset = 0; offset <= 28 && dates.length < 8; offset++) {
    const day = new Date(today + offset * bookingNotice);
    const hours = weeklyHours[day.getUTCDay()];
    if (!hours) continue;
    const date = day.toISOString().slice(0, 10);
    const midday = day.getTime() + 16 * 60 * minute;
    const zone = atlantaOffset.formatToParts(midday).find(part => part.type === 'timeZoneName').value.slice(3);
    const midnight = Date.parse(`${date}T00:00:00${zone}`);
    const openings = [];
    for (let startMinute = hours[0]; startMinute + length <= hours[1]; startMinute += 30) {
      const start = midnight + startMinute * minute;
      const end = start + length * minute;
      if (start < now + bookingNotice) continue;
      if (reservations.some(booked => start < booked.end + travelBuffer && end + travelBuffer > booked.start)) continue;
      openings.push({start, end, label: timeLabel.format(start)});
    }
    if (openings.length) dates.push({date, openings, times: openings.map(slot => slot.label)});
  }
  return dates;
}

function appointmentLength() {
  return selectedService === 'Consultation' ? 20 : Number(duration.value || 60);
}

function selectedOpening() {
  const date = document.querySelector('#date').value;
  const time = document.querySelector('#time').value;
  return buildAvailability(appointmentLength()).find(day => day.date === date)
    ?.openings.find(slot => slot.label === time);
}

function reserveDemoOpening({start, end}) {
  demoReservations = [...reservationList().filter(booking => booking.end + travelBuffer > Date.now()), {start, end}];
  try { localStorage.setItem(demoReservationsKey, JSON.stringify(demoReservations)); } catch {}
}

duration.addEventListener('change', renderAvailability);
window.addEventListener('storage', event => {
  if (event.key === demoReservationsKey) renderAvailability();
});
function renderAvailability(){
  availability = buildAvailability(appointmentLength());
  const next = buildAvailability(60)[0];
  document.querySelector('#nextOpening').textContent = next
    ? `${dayLabel.format(new Date(next.date))} · ${next.times[0]}`
    : 'Check availability';
  const dateInput = document.querySelector('#date');
  const timeInput = document.querySelector('#time');
  const day = availability.find(item => item.date === dateInput.value);
  if (!day) dateInput.value = '';
  if (!day?.times.includes(timeInput.value)) timeInput.value = '';
  const dates=document.querySelector('#availabilityDates');dates.innerHTML=availability.map(({date})=>{const day=new Date(date+'T12:00:00');return `<button type="button" role="listitem" data-date="${date}" aria-pressed="false"><small>${day.toLocaleDateString('en-US',{weekday:'short'})}</small><strong>${day.getDate()}</strong><span>${day.toLocaleDateString('en-US',{month:'short'})}</span></button>`}).join('');dates.querySelectorAll('button').forEach(button=>button.addEventListener('click',()=>selectAvailableDate(button.dataset.date)));syncAvailabilityUI();}
function selectAvailableDate(date){document.querySelector('#date').value=date;document.querySelector('#time').value='';syncAvailabilityUI();saveDraft();}
function selectAvailableTime(time){document.querySelector('#time').value=time;syncAvailabilityUI();saveDraft();}
function syncAvailabilityUI(){const date=document.querySelector('#date').value;const time=document.querySelector('#time').value;document.querySelectorAll('#availabilityDates button').forEach(button=>{const active=button.dataset.date===date;button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active));});const opening=availability.find(item=>item.date===date);const label=document.querySelector('#selectedDateLabel');const times=document.querySelector('#availabilityTimes');if(!opening){label.textContent='Select an available date to see times.';times.innerHTML='';return}label.textContent=new Date(date+'T12:00:00').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});times.innerHTML=opening.times.map(slot=>`<button type="button" class="${slot===time?'selected':''}" aria-pressed="${slot===time}" data-time="${slot}">${slot}</button>`).join('');times.querySelectorAll('button').forEach(button=>button.addEventListener('click',()=>selectAvailableTime(button.dataset.time)));}
renderAvailability();
const observer=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting)e.target.classList.add('seen')}),{threshold:.12});
document.querySelectorAll('.service,.care article,.process li').forEach(el=>observer.observe(el));
const menuButton=document.querySelector('.menu');
const primaryNav=document.querySelector('.nav nav');
menuButton?.addEventListener('click',()=>{const open=primaryNav.classList.toggle('mobile-open');menuButton.setAttribute('aria-expanded',String(open));menuButton.textContent=open?'×':'☰'});
primaryNav?.querySelectorAll('a').forEach(link=>link.addEventListener('click',()=>{primaryNav.classList.remove('mobile-open');menuButton.textContent='☰';menuButton.setAttribute('aria-expanded','false')}));
const toast=document.querySelector('.site-toast');
let toastTimer;
document.querySelectorAll('.social-placeholder').forEach(link=>link.addEventListener('click',event=>{event.preventDefault();toast.textContent=`${link.dataset.network} link coming soon`;toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),2200)}));

const packageDialog = document.querySelector('#packageDialog');
document.querySelectorAll('.choose-package').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelector('#chosenPackage').textContent = button.dataset.package;
    document.querySelector('#chosenPackagePrice').textContent = '$' + button.dataset.price + ' / month';
    document.querySelector('#chosenPackageExtras').textContent = button.dataset.package === 'Haus Experience'
      ? 'Aromatherapy and scalp massage are included at each session upon request.'
      : 'Optional treatments and longer sessions are available for an additional fee.';
    packageDialog.showModal();
  });
});
document.querySelectorAll('.package-close, .package-done').forEach(button => {
  button.addEventListener('click', () => packageDialog.close());
});
packageDialog.addEventListener('click', event => {
  if (event.target === packageDialog) packageDialog.close();
});
