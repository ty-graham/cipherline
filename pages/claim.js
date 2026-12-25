// Claim page: renders the public profile card, records an approval through /api/claim.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var slug = location.pathname.split('/').filter(Boolean).pop();
  var base = location.origin;
  var sha = null;

  function hex(buf) {
    var b = new Uint8Array(buf), out = '';
    for (var i = 0; i < b.length; i++) out += ('0' + b[i].toString(16)).slice(-2);
    return out;
  }
  function row(k, v, href) {
    var tr = document.createElement('tr');
    var a = document.createElement('td'); a.textContent = k;
    var b = document.createElement('td');
    if (href) {
      var link = document.createElement('a'); link.href = href; link.target = '_blank'; link.rel = 'noopener'; link.textContent = v;
      b.appendChild(link);
    } else b.textContent = v;
    tr.append(a, b);
    return tr;
  }
  function rowWithSource(k, v, src) {
    var tr = row(k, v, src);
    var b = tr.children[1];
    if (src) {
      var s = document.createElement('div'); s.className = 'src';
      var link = document.createElement('a'); link.href = src; link.target = '_blank'; link.rel = 'noopener'; link.textContent = 'source: ' + src.replace(/^https?:\/\//, '');
      s.appendChild(link);
      b.appendChild(s);
    }
    return tr;
  }

  async function boot() {
    var snip = $('snippet');
    if (snip) snip.textContent = '<script src="' + base + '/c/' + slug + '.js" async><\/script>';
    if ($('embedlink')) $('embedlink').textContent = 'Hosted iframe: ' + base + '/embed/' + slug;

    var res = await fetch(new URL(base + '/profiles/' + slug + '.json'), { cache: 'no-store' });
    if (!res.ok) throw new Error('profile ' + res.status);
    var bytes = await res.arrayBuffer();
    sha = hex(await crypto.subtle.digest('SHA-256', bytes));
    var p = JSON.parse(new TextDecoder().decode(bytes));

    var tbl = $('facts');
    tbl.innerHTML = '';
    var badge = document.createElement('span');
    badge.className = 'badge ' + (p.status || '');
    badge.textContent = p.status || 'unclaimed';
    tbl.appendChild(row('Status', ''));
    tbl.rows[0].children[1].appendChild(badge);
    if (p.site_url) tbl.appendChild(rowWithSource('Site', p.site_url.replace(/^https?:\/\//, ''), p.site_url));
    if (p.hotline) tbl.appendChild(rowWithSource('24-hour crisis line', p.hotline, (p.site_url || '') + 'crisis-line/'));
    if (p.locale) tbl.appendChild(row('Serves', p.locale));
    (p.facts || []).forEach(function (f) { tbl.appendChild(rowWithSource(f.label, f.value, f.source)); });
    if (p.description) tbl.appendChild(row('About', p.description));
    $('cardhash').textContent = 'Card hash: ' + sha;

    var manifest = null;
    try {
      manifest = await (await fetch(new URL(base + '/manifest.json'), { cache: 'no-store' })).json();
      if ($('cardhash')) $('cardhash').textContent = 'Card hash: ' + sha + (manifest.release ? ' · release r' + manifest.release : '');
      var signed = manifest.profiles && manifest.profiles[slug];
      if (signed && signed !== sha) {
        if ($('cardhash')) $('cardhash').textContent = 'Card hash: ' + sha + ' · does not match signed release r' + manifest.release;
        var b = $('approve'); if (b) b.disabled = true;
      }
    } catch (e) {}
  }

  async function sendCode() {
    var email = ($('email').value || '').trim();
    var out = $('result');
    if (!email) { out.className = 'bad'; out.textContent = 'Enter your email first.'; return; }
    out.className = ''; out.textContent = 'Sending code…';
    try {
      var r = await fetch(new URL(base + '/api/claim/start'), {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: slug, email: email, profile_sha256: sha }),
      });
      var d = await r.json();
      if (!r.ok) throw new Error(d.error || ('http ' + r.status));
      $('coderow').hidden = false;
      $('code').focus();
      out.className = 'ok';
      out.textContent = 'Code sent. Check ' + email + ' for the 6-digit code (valid 10 minutes).';
    } catch (e) {
      out.className = 'bad';
      out.textContent = 'Could not send code: ' + e.message;
    }
  }

  async function approve() {
    var btn = $('approve'), out = $('result');
    var email = ($('email').value || '').trim();
    var code = ($('code').value || '').trim();
    if (!code) { out.className = 'bad'; out.textContent = 'Enter the 6-digit code from your email.'; return; }
    btn.disabled = true;
    out.className = ''; out.textContent = 'Verifying and recording…';
    try {
      var r = await fetch(new URL(base + '/api/claim'), {
        method: 'POST',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: slug, email: email, code: code, profile_sha256: sha }),
      });
      var d = await r.json();
      if (!r.ok) throw new Error(d.error || ('http ' + r.status));
      out.className = 'ok';
      if (d.recorded) {
        out.textContent = 'Recorded in the public repo: ' + d.path + (d.commit ? ' · commit ' + d.commit.slice(0, 10) : ' · already recorded') + ' · ' + d.approval.approved_at;
      } else {
        out.textContent = 'Approval prepared at ' + d.approval.approved_at + '. Not persisted yet (' + (d.note || 'approval desk not configured') + '). Send this page link to the approval desk to record it.';
      }
    } catch (e) {
      out.className = 'bad';
      out.textContent = 'Could not record: ' + e.message;
    }
    btn.disabled = false;
  }

  var sendBtn = $('sendcode');
  if (sendBtn) sendBtn.addEventListener('click', sendCode);
  var btn = $('approve');
  if (btn) btn.addEventListener('click', approve);
  boot().catch(function (e) {
    var tbl = $('facts');
    if (tbl) { tbl.innerHTML = ''; tbl.appendChild(row('Error', e.message)); }
  });
})();
