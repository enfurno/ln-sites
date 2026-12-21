/* Loaded Nacho homepage forms: contact + subscribe wording, real submit to /api/contact.
   The form stays hidden until this handler is attached, so JS-off visitors see the
   visible email/phone details instead of a dead form. */
const t0=Date.now();
async function send(form,url,okText){
  const m=form.parentElement.querySelector('.msg')||form.querySelector('.msg');
  const btn=form.querySelector('button[type=submit]');
  if(!form.checkValidity()){m.className='msg err';m.textContent='Please fill in the required fields with a valid email.';return}
  const data=Object.fromEntries(new FormData(form));
  const phone=String(data.phone||'').trim(),pd=phone.replace(/\D/g,'');
  if(phone&&(!/^[0-9+()\-.\s]{7,40}$/.test(phone)||pd.length<7||pd.length>15)){m.className='msg err';m.textContent='Please enter a valid phone number, or leave it blank.';return}
  data.elapsed=Date.now()-t0;
  btn.disabled=true;m.className='msg';m.textContent='Sending…';
  try{
    const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
    const j=await r.json();
    if(!r.ok||!j.ok)throw new Error(j.error||'Something went wrong');
    form.reset();m.className='msg ok';m.textContent=okText;
  }catch(e){m.className='msg err';m.textContent=e.message}
  finally{btn.disabled=false}
}
(()=>{
  const f=document.getElementById('contact-form');
  if(!f)return;
  f.addEventListener('submit',e=>{e.preventDefault();send(e.target,'/api/contact',"Thanks! We got your message and will be in touch.")});
  f.hidden=false;
})();
