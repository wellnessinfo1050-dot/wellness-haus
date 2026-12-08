import { supabaseConfig } from './supabase-config.js';

const $ = selector => document.querySelector(selector);
const dialog = $('#bookingDialog');
const stepEls = [...document.querySelectorAll('.booking-step')];
const dots = [...document.querySelectorAll('.steps span')];
const serviceButtons = [...document.querySelectorAll('.select-list button')];
const duration = $('#duration');
const targetedScraping = $('#targetedScraping');
const scrapingNotes = $('#scrapingNotes');
const serviceIds = {Swedish:'swedish', 'Deep Tissue':'deep-tissue', 'Sports Stretch':'sports-stretch', 'Happy Feet':'happy-feet', 'Back Treatment':'back-treatment', Consultation:'consultation'};
const addonIds = {'Stretch':'stretch','Scalp Massage':'scalp','Aromatherapy':'aromatherapy','Reflexology Foot Massage':'reflexology','Targeted Scraping':'scraping'};
const addonNames = Object.fromEntries(Object.entries(addonIds).map(([name,id])=>[id,name]));
const timeLabel = new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York',hour:'numeric',minute:'2-digit'});
const dateLabel = new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York',weekday:'long',month:'long',day:'numeric',year:'numeric'});
const money = cents => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(cents/100);
let selectedService = 'Swedish';
let availability = [];
let availabilityRevision = 0;
let availabilityLoading = false;
let submitting = false;
let pendingSubmission = null;
const pendingKey = 'wellnessHausPendingRequest';
try {
  const saved = JSON.parse(sessionStorage.getItem(pendingKey)||'null');
  if (saved?.p_request_id && saved?.p_starts_at && saved?.p_service_id) pendingSubmission = saved;
} catch {}

async function rpc(name, payload) {
  const response = await fetch(`${supabaseConfig.url}/rest/v1/rpc/${name}`, {
    method:'POST', headers:{apikey:supabaseConfig.publishableKey,'Content-Type':'application/json'},
    body:JSON.stringify(payload), signal:AbortSignal.timeout(20000),
  });
  let data;
  try { data = await response.json(); } catch { throw new Error('Connection interrupted'); }
  if (!response.ok) {
    const error = new Error(data.message || 'Unable to complete your request.');
    error.code = data.code;
    // A server/network failure can occur after a write committed; retry its UUID.
    error.definite = response.status >= 400 && response.status < 500;
    throw error;
  }
  return data;
}
function status(message='') {
  $('#bookingStatus').textContent = message;
  $('#bookingStatus').hidden = !message;
}
function showStep(n) {
  stepEls.forEach(s=>s.classList.toggle('active',Number(s.dataset.step)===n));
  dots.forEach((d,i)=>d.classList.toggle('active',i<n));
  document.querySelector('.booking-main').scrollTop = 0;
}
function syncScrapingNotes() {
  $('#scrapingNotesField').hidden = !targetedScraping.checked;
  scrapingNotes.disabled = !targetedScraping.checked;
}
function selectService(button) {
  const previous = selectedService === button.dataset.value ? duration.value : '';
  selectedService = button.dataset.value;
  serviceButtons.forEach(choice=>choice.classList.toggle('selected',choice===button));
  duration.replaceChildren(...button.dataset.rates.split(',').map(rate=>{
    const [minutes,price] = rate.split(':');
    const option = new Option(`${minutes} min · $${price}`,minutes);
    option.dataset.price = price;
    return option;
  }));
  if (previous) duration.value = previous;
}
function setBookingMode() {
  const consultation = selectedService === 'Consultation';
  $('.mobile-booking').hidden = consultation;
  $('.consultation-booking').hidden = !consultation;
  $('#detailsHeading').textContent = consultation ? 'Request your consultation.' : 'Personalize your care.';
  $('#reviewButton').textContent = 'Review appointment →';
}
function setPending(payload) {
  pendingSubmission = payload;
  try {
    if(payload) sessionStorage.setItem(pendingKey,JSON.stringify(payload));
    else sessionStorage.removeItem(pendingKey);
  } catch {}
  document.querySelectorAll('.back').forEach(button=>button.disabled=Boolean(payload));
}
function openBooking(service='Swedish') {
  if (submitting) return;
  status();
  $('#requestConsent').checked = false;
  if (pendingSubmission) {
    setPending(pendingSubmission);
    const previousName=Object.keys(serviceIds).find(name=>serviceIds[name]===pendingSubmission.p_service_id);
    if(previousName==='Consultation')selectedService=previousName;
    else if(previousName){selectService(serviceButtons.find(b=>b.dataset.value===previousName));duration.value=String(pendingSubmission.p_duration_minutes);}
    setBookingMode();
    for(const [id,key] of Object.entries({firstName:'p_first_name',lastName:'p_last_name',email:'p_email',phone:'p_phone',address:'p_address',scrapingNotes:'p_scraping_notes'}))$('#'+id).value=pendingSubmission[key]||'';
    document.querySelectorAll('.add-ons input').forEach(input=>input.checked=pendingSubmission.p_addon_ids.includes(addonIds[input.value]));
    syncScrapingNotes();
    renderSummary(pendingSubmission);
    $('#confirmButton').textContent = 'Retry / check request';
    status('A previous request needs a connection check. Retry below to retrieve its result without sending a duplicate.');
    showStep(3);
  } else {
    if(service==='Consultation') {
      selectedService=service;
      document.querySelectorAll('.add-ons input').forEach(input=>input.checked=false);
    } else selectService(serviceButtons.find(button=>button.dataset.value===service)||serviceButtons[0]);
    setBookingMode(); syncScrapingNotes(); restoreDraft();
    renderAvailability(); showStep(service==='Consultation'?2:1);
  }
  dialog.showModal();
}
const draftFields=['address','date','time','firstName','lastName','email','phone'];
function saveDraft() {
  const draft=Object.fromEntries(draftFields.map(id=>[id,$('#'+id).value||'']));
  try { localStorage.setItem('wellnessHausBookingDraft',JSON.stringify(draft)); } catch {}
}
function restoreDraft() {
  try {
    const draft=JSON.parse(localStorage.getItem('wellnessHausBookingDraft')||'{}');
    draftFields.forEach(id=>{if(typeof draft[id]==='string')$('#'+id).value=draft[id];});
  } catch {}
}
function appointmentLength() { return selectedService==='Consultation'?20:Number(duration.value||60); }
function selectedOpening() {
  if (availabilityLoading) return null;
  const opening=availability.find(day=>day.date===$('#date').value)?.openings.find(slot=>slot.label===$('#time').value);
  return opening && opening.start>=Date.now()+24*60*60000 ? opening : null;
}
async function renderAvailability() {
  const revision=++availabilityRevision;
  availabilityLoading=true; availability=[];
  $('#availabilityDates').replaceChildren(); $('#availabilityTimes').replaceChildren();
  $('#availabilityStatus').textContent='Loading available appointments…';
  $('#retryAvailability').hidden=true;
  $('#reviewButton').disabled=true;
  try {
    const rows=await rpc('wh_available_slots',{p_service_id:serviceIds[selectedService],p_duration_minutes:appointmentLength()});
    if(revision!==availabilityRevision)return;
    for(const row of rows) {
      let day=availability.find(item=>item.date===row.local_date);
      if(!day) {day={date:row.local_date,openings:[],times:[]};availability.push(day);}
      const start=Date.parse(row.starts_at);
      const label=timeLabel.format(start);
      day.openings.push({start,end:Date.parse(row.ends_at),label,priceCents:row.price_cents});
      day.times.push(label);
    }
    const next=availability[0]?.openings[0];
    $('#nextOpening').textContent=next ? `${dateLabel.format(next.start)} · ${next.label}` : 'Check availability';
    const chosenDay=availability.find(day=>day.date===$('#date').value);
    if(!chosenDay)$('#date').value='';
    if(!chosenDay?.times.includes($('#time').value))$('#time').value='';
    $('#availabilityStatus').textContent=availability.length?'Choose a date. Times are shown in Atlanta time.':'No openings are currently available. Please check back.';
    for(const {date} of availability) {
      const day=new Date(date+'T12:00:00Z');
      const button=document.createElement('button'); button.type='button';button.setAttribute('role','listitem');button.dataset.date=date;
      for(const [tag,options] of [['small',{weekday:'short'}],['strong',{day:'numeric'}],['span',{month:'short'}]]) {
        const node=document.createElement(tag);node.textContent=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',...options}).format(day);button.append(node);
      }
      button.addEventListener('click',()=>{status();$('#date').value=date;$('#time').value='';syncAvailabilityUI();saveDraft();});
      $('#availabilityDates').append(button);
    }
    availabilityLoading=false;syncAvailabilityUI();
  } catch {
    if(revision!==availabilityRevision)return;
    $('#availabilityStatus').textContent='Unable to load availability. Please try again.';
    $('#retryAvailability').hidden=false;
    $('#selectedDateLabel').textContent='';
    $('#nextOpening').textContent='Check availability';
  } finally {
    if(revision===availabilityRevision){availabilityLoading=false;$('#reviewButton').disabled=!availability.length;}
  }
}
function syncAvailabilityUI() {
  const date=$('#date').value,time=$('#time').value;
  document.querySelectorAll('#availabilityDates button').forEach(button=>{
    const active=button.dataset.date===date;button.classList.toggle('selected',active);button.setAttribute('aria-pressed',String(active));
  });
  const opening=availability.find(item=>item.date===date);
  $('#selectedDateLabel').textContent=opening?dateLabel.format(opening.openings[0].start):'Select an available date to see times.';
  $('#availabilityTimes').replaceChildren();
  for(const slot of opening?.openings||[]) {
    const button=document.createElement('button');button.type='button';button.textContent=slot.label;
    button.classList.toggle('selected',slot.label===time);button.setAttribute('aria-pressed',String(slot.label===time));
    button.addEventListener('click',()=>{status();$('#time').value=slot.label;syncAvailabilityUI();saveDraft();});
    $('#availabilityTimes').append(button);
  }
}
function makePayload(opening) {
  const consultation=selectedService==='Consultation';
  return {
    p_request_id:crypto.randomUUID(),p_service_id:serviceIds[selectedService],p_duration_minutes:appointmentLength(),
    p_starts_at:new Date(opening.start).toISOString(),p_first_name:$('#firstName').value.trim(),p_last_name:$('#lastName').value.trim(),
    p_email:$('#email').value.trim(),p_phone:$('#phone').value.trim(),
    p_address:consultation?null:$('#address').value.trim(),
    p_addon_ids:consultation?[]:[...document.querySelectorAll('.add-ons input:checked')].map(input=>addonIds[input.value]),
    p_scraping_notes:!consultation&&targetedScraping.checked?scrapingNotes.value.trim():null,
    p_meeting_type:consultation?$('input[name="meeting"]:checked').value:null,
  };
}
function renderSummary(payload,basePrice) {
  const consultation=payload.p_service_id==='consultation';
  const name=Object.keys(serviceIds).find(name=>serviceIds[name]===payload.p_service_id)||payload.p_service_id;
  $('#summaryService').textContent=`${name} · ${payload.p_duration_minutes} min`;
  $('#summaryAddonsRow').hidden=consultation;
  $('#summaryAddons').textContent=payload.p_addon_ids.map(id=>addonNames[id]||id).join(', ')||'None';
  $('#summaryScrapingRow').hidden=!payload.p_scraping_notes;
  $('#summaryScraping').textContent=payload.p_scraping_notes||'';
  $('#summaryWhen').textContent=`${dateLabel.format(new Date(payload.p_starts_at))} · ${timeLabel.format(new Date(payload.p_starts_at))} ET`;
  $('#summaryLocationLabel').textContent=consultation?'Meeting':'Location';
  $('#summaryLocation').textContent=payload.p_meeting_type||payload.p_address;
  $('.mobile-summary').hidden=consultation;
  $('#summaryClient').textContent=`${payload.p_first_name} ${payload.p_last_name} · ${payload.p_email}`;
  // The receipt's price is always computed by the database, never accepted from here.
  const base=basePrice??(consultation?2000:Number(serviceButtons.find(b=>serviceIds[b.dataset.value]===payload.p_service_id)?.dataset.rates.split(',').find(r=>r.split(':')[0]===String(payload.p_duration_minutes))?.split(':')[1]||0)*100);
  const addons=payload.p_addon_ids.reduce((sum,id)=>sum+Number([...document.querySelectorAll('.add-ons input')].find(input=>addonIds[input.value]===id)?.dataset.price||0)*100,0);
  $('#deposit').textContent=money(base+addons);
  $('#balanceRow').hidden=false;
  $('#balance').textContent='Arranged after confirmation';
  $('#confirmButton').textContent='Send appointment request ↗';
}
let reviewedPayload=null;
$('#reviewButton').addEventListener('click',()=>{
  status();
  if(selectedService!=='Consultation'&&!$('#address').value.trim()){status('Enter your service address.');$('#address').focus();return;}
  const opening=selectedOpening();
  if(!opening){status('Select an available appointment time.');renderAvailability();return;}
  for(const id of ['firstName','email','phone']) {
    const input=$('#'+id);
    if(!input.value.trim()||!input.checkValidity()){status('Enter your name and valid contact details.');input.focus();return;}
  }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test($('#email').value.trim())||!/^\d{7,15}$/.test($('#phone').value.replace(/\D/g,''))){status('Enter a valid email and phone number.');return;}
  saveDraft();reviewedPayload=makePayload(opening);renderSummary(reviewedPayload,opening.priceCents);$('#requestConsent').checked=false;showStep(3);
});
$('#confirmButton').addEventListener('click',async()=>{
  if(submitting)return;
  if(!pendingSubmission&&!$('#requestConsent').checked){status('Please acknowledge that your request needs confirmation.');$('#requestConsent').focus();return;}
  const payload=pendingSubmission||reviewedPayload;
  if(!payload)return;
  setPending(payload);submitting=true;status('Sending your request…');
  $('#confirmButton').disabled=true;$('.close').disabled=true;
  try {
    const receipt=await rpc('wh_request_booking',payload);
    if(!receipt?.appointment_id)throw new Error('Missing receipt');
    setPending(null);reviewedPayload=null;
    $('#requestReceipt').textContent=`Reference: ${receipt.appointment_id.slice(0,8).toUpperCase()} · Service total: ${money(receipt.total_cents)} · ${receipt.status==='pending'?'Awaiting confirmation':receipt.status.replaceAll('_',' ')}`;
    status();$('#time').value='';saveDraft();renderAvailability();showStep(4);
  } catch(error) {
    if(error.definite) {
      setPending(null);reviewedPayload=null;
      status(error.code==='23P01'?'That time was just taken. Please choose another opening.':error.code==='22023'?error.message:'Your request could not be saved. Please try again.');
      renderAvailability();showStep(2);
    } else {
      status('We could not confirm the result. Retry below to check safely; the same request will not be duplicated.');
      $('#confirmButton').textContent='Retry / check request';
    }
  } finally {submitting=false;$('#confirmButton').disabled=false;$('.close').disabled=false;}
});
document.querySelectorAll('.open-booking').forEach(button=>button.addEventListener('click',()=>openBooking()));
document.querySelectorAll('.choose-service').forEach(button=>button.addEventListener('click',()=>openBooking(button.dataset.service||button.closest('[data-service]')?.dataset.service)));
document.querySelectorAll('.book-consultation').forEach(button=>button.addEventListener('click',()=>openBooking('Consultation')));
serviceButtons.forEach(button=>button.addEventListener('click',()=>{if(pendingSubmission)return;selectService(button);setBookingMode();syncScrapingNotes();status();renderAvailability();showStep(2);}));
document.querySelectorAll('.back').forEach((button,i)=>button.addEventListener('click',()=>{if(!pendingSubmission){status();showStep(i===0?1:2);}}));
$('.close').addEventListener('click',()=>{if(!submitting)dialog.close();});
$('.close-success').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',event=>{if(event.target===dialog&&!submitting)dialog.close();});
dialog.addEventListener('cancel',event=>{if(submitting)event.preventDefault();});
draftFields.forEach(id=>$('#'+id).addEventListener('input',saveDraft));
targetedScraping.addEventListener('change',syncScrapingNotes);
duration.addEventListener('change',renderAvailability);
$('#retryAvailability').addEventListener('click',renderAvailability);
// Reload shared availability when returning to an open booking dialog.
window.addEventListener('focus',()=>{if(dialog.open&&!pendingSubmission&&!submitting)renderAvailability();});
selectService(serviceButtons[0]);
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
