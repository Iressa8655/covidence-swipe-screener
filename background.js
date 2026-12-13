// Background worker: talks to the local Ollama server so the Covidence page never does.
// Only http://localhost:11434 is contacted; nothing leaves this computer.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'doi') {
    // Covidence's list does not show the DOI, so look the title up in CrossRef.
    const norm = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    fetch('https://api.crossref.org/works?rows=3&select=DOI,title&query.bibliographic=' + encodeURIComponent(msg.title))
      .then(r => r.json())
      .then(j => {
        const hit = (j.message?.items || []).find(it => norm(it.title?.[0] || '') === norm(msg.title));
        reply({doi: hit ? hit.DOI : ''});
      })
      .catch(() => reply({doi: ''}));
    return true;
  }
  if (msg.type !== 'llm') return false;
  fetch('http://localhost:11434/api/chat', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      model: msg.model || 'qwen2.5:14b',
      stream: false,
      format: 'json',
      options: {temperature: 0, num_ctx: 8192},  // room for long criteria,
      messages: [{role: 'system', content: msg.system}, {role: 'user', content: msg.user}]
    })
  })
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('Ollama HTTP ' + r.status))))
    .then(j => reply({ok: true, text: j.message?.content || ''}))
    .catch(e => reply({ok: false, error: String(e.message || e)}));
  return true;  // keep the channel open for the async reply
});
