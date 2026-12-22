(function(){
  var f = document.getElementById('cform');
  if (!f) return;
  var status = document.getElementById('cf-status');
  var btn = f.querySelector('button[type=submit]');
  var ts = 0;
  f.addEventListener('focusin', function(){ if (!ts) ts = Date.now(); }, { once: true });
  function say(msg, bad){ status.textContent = msg; status.className = 'cform-status' + (bad ? ' bad' : ' ok'); }
  f.addEventListener('submit', function(e){
    e.preventDefault();
    var email = f.elements.email.value.trim();
    var message = f.elements.message.value.trim();
    if (!email || !message) { say('Add your email and a message.', true); return; }
    if (!ts) ts = Date.now() - 5000;
    btn.disabled = true;
    say('Sending…', false);
    fetch('/api/contact', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: email, message: message, website: f.elements.website.value, ts: ts })
    })
      .then(function(r){ return r.json().then(function(d){ return { ok: r.ok, d: d }; }); })
      .then(function(res){
        if (res.ok && res.d && res.d.ok) {
          f.reset(); ts = 0;
          say('Sent. Tyler will reply to ' + email + '.', false);
        } else {
          say((res.d && res.d.error) || 'Could not send. Email contact@privatelantern.com instead.', true);
        }
      })
      .catch(function(){ say('Could not send. Email contact@privatelantern.com instead.', true); })
      .then(function(){ btn.disabled = false; });
  });
})();
