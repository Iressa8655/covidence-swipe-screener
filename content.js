// Covidence Swipe Screener content script.
// S open · ← No · → Yes · ↑ / ↓ Maybe · P protocol · Esc close.
// Each Covidence review keeps its own protocol (framework, terms, criteria).
(() => {
  const LABELS = {no: /^(no|exclude)$/i, maybe: /^maybe$/i, yes: /^(yes|include)$/i};

  // Same list as Covidence's "Question framework" menu.
  const FRAMEWORKS = {
    PICOS: ['Population', 'Intervention', 'Comparison', 'Outcome', 'Study Design'],
    PECOS: ['Population', 'Exposure', 'Comparison', 'Outcome', 'Study Design'],
    SPIDER: ['Sample', 'Phenomenon of Interest', 'Design', 'Evaluation', 'Research Type'],
    PICo: ['Population', 'Phenomenon of Interest', 'Context'],
    PCC: ['Population', 'Concept', 'Context'],
    SPICE: ['Setting', 'Perspective', 'Intervention', 'Comparison', 'Evaluation'],
    Other: ['Criteria']
  };
  const COLOURS = ['#f9c74f', '#90e0ef', '#b8f2a0', '#cdb4db', '#ffd6a5'];
  const KEYWORD_COLOUR = '#f4a6c6';
  const STOP = new Set(('a an the of in on for to with and or by at from as is are be not no any all other '
    + 'study studies include included includes inclusion exclude excluded excludes exclusion criteria '
    + 'e.g eg i.e ie etc such that which who whose their there this these those were was using use used '
    + 'including includes any explicitly relevant only must should may will within without between among both either').split(' '));

  // Whole protocol text → framework fields, general include / exclude, search terms.
  // Ignores background, methods etc. Only reads eligibility lines and Boolean search lines.
  function parseProtocol(raw, framework) {
    const fields = FRAMEWORKS[framework];
    const out = {general: {include: '', exclude: ''}, search: ''};
    fields.forEach(f => { out[f] = {include: '', exclude: ''}; });
    const fieldRe = f => new RegExp('^[^a-z]*' + f.split(' ').join('[^a-z]+') + '(?![a-z])[^a-z(]*', 'i');
    const HEADING = /^(\d+(\.\d+)*\.?\s+\S|#+\s)/;
    let target = null, mode = 'include';
    raw.split(/\r?\n/).forEach(line => {
      let rest = line.trim();
      if (!rest) return;
      if (/\b(AND|OR)\b/.test(rest) && /\(.*\bOR\b.*\)/.test(rest)) {
        out.search += rest + '\n';
        return;
      }
      if (HEADING.test(rest)) {
        target = /eligib|inclusion|criteria|pcc|pico|spider|spice/i.test(rest) ? out.general : null;
        mode = 'include';
        return;
      }
      const hit = fields.find(f => fieldRe(f).test(rest));
      if (hit) {
        target = out[hit];
        mode = 'include';
        rest = rest.replace(fieldRe(hit), '');
      }
      const m = rest.match(/^[\W\d]*(include[sd]?|inclusion( criteria)?|exclude[sd]?|exclusion( criteria)?)\s*[:\-–.]?/i);
      if (m) {
        if (!target || (!hit && !rest.slice(m[0].length).trim())) target = out.general;
        mode = /^[\W\d]*inc/i.test(m[0]) ? 'include' : 'exclude';
        rest = rest.slice(m[0].length);
      }
      if (target && rest.trim()) target[mode] += rest.trim() + '\n';
    });
    return out;
  }

  // .docx → plain text (paragraphs on lines, table cells joined with tabs).
  async function docxToText(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const dv = new DataView(buf.buffer);
    let eocd = buf.length - 22;
    while (eocd > 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
    let ptr = dv.getUint32(eocd + 16, true);
    const count = dv.getUint16(eocd + 10, true);
    for (let i = 0; i < count; i++) {
      const method = dv.getUint16(ptr + 10, true), size = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true), extra = dv.getUint16(ptr + 30, true);
      const comment = dv.getUint16(ptr + 32, true), local = dv.getUint32(ptr + 42, true);
      const name = new TextDecoder().decode(buf.slice(ptr + 46, ptr + 46 + nameLen));
      if (name === 'word/document.xml') {
        const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
        let data = buf.slice(start, start + size);
        if (method === 8) {
          data = new Uint8Array(await new Response(
            new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
        }
        const xml = new DOMParser().parseFromString(new TextDecoder().decode(data), 'application/xml');
        const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
        const pText = p => [...p.getElementsByTagNameNS(W, '*')]
          .map(n => (n.localName === 't' ? n.textContent : n.localName === 'tab' ? '\t' : '')).join('');
        const body = xml.getElementsByTagNameNS(W, 'body')[0];
        const lines = [];
        [...body.children].forEach(el => {
          if (el.localName === 'p') lines.push(pText(el));
          if (el.localName === 'tbl') {
            [...el.getElementsByTagNameNS(W, 'tr')].forEach(tr => lines.push(
              [...tr.getElementsByTagNameNS(W, 'tc')].map(tc =>
                [...tc.getElementsByTagNameNS(W, 'p')].map(pText).join(' ')).join('\t')));
          }
        });
        return lines.join('\n');
      }
      ptr += 46 + nameLen + extra + comment;
    }
    throw new Error('word/document.xml not found');
  }

  // Long protocol phrase → short terms that actually appear in abstracts.
  // "clinical teams who receive" → "clinical team*"; "Clinicians" → "clinician*".
  const FILLER = new Set(('who whom receive interpret act mapped domains explicitly discuss shape '
    + 'various different related relevant particular general specific based').split(' '));
  function shortenTerms(list) {
    const seen = new Set();
    return list.split(',').map(t => t.trim()).filter(Boolean).map(t => {
      const words = t.split(/ +/).filter(w => !STOP.has(w.toLowerCase()) && !FILLER.has(w.toLowerCase()));
      return words.slice(0, 2).map((w, i, a) =>
        (i === a.length - 1 && /[a-z]{4,}s$/i.test(w) && !/ss$/i.test(w)) ? w.slice(0, -1) + '*' : w).join(' ');
    }).filter(t => t.replace('*', '').length >= 3)
      .filter(t => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
      .join(', ');
  }

  // Free text → short keyword phrases worth highlighting.
  function extractTerms(text) {
    const seen = new Set();
    return (text || '')
      .split(/[,;\n•·\/()]|\s+(?:or|and|vs\.?|versus)\s+/i)
      .map(t => t.replace(/^[\s\-*\d.)]+|[\s.:]+$/g, '').trim())
      .map(t => t.split(/\s+/).filter((w, i, a) =>
        !(STOP.has(w.toLowerCase()) && (i === 0 || i === a.length - 1))).join(' '))
      .filter(t => t.length >= 3 && t.split(' ').length <= 4 && !STOP.has(t.toLowerCase()))
      .filter(t => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
      .join(', ');
  }
  const EXCLUDE_COLOUR = '#ff6b6b';

  const reviewId = () => (location.pathname.match(/reviews\/(\d+)/) || [])[1] || 'default';
  const storageKey = () => `review_${reviewId()}`;
  let protocol = null;

  // Notes: one per paper, kept in this browser, keyed by review + title.
  const notesKey = () => `notes_${reviewId()}`;
  let notes = {};
  const noteId = title => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 160);
  function loadNotes(cb) {
    chrome.storage.local.get(notesKey(), s => { notes = s[notesKey()] || {}; cb(); });
  }
  let unexported = 0;  // notes written since the last export
  // Covidence ID (#21) is what you search for in Covidence; DOI finds the paper anywhere.
  function paperInfo(box, title) {
    const text = box.innerText;
    return {
      title,
      covidenceId: (text.match(/#\s?(\d+)/) || [])[1] || '',
      doi: ((text.match(/\b10\.\d{4,9}\/[^\s"<>]+/) || [])[0] || '').replace(/[.,;)]+$/, ''),
      firstAuthorYear: (text.match(/#\s?\d+\s*-\s*([^\n·]+?\d{4})/) || [])[1] || ''
    };
  }
  function saveNote(info, text, vote) {
    if (!info?.title) return;
    const id = noteId(info.title);
    const clean = text.trim();
    if (!clean && !notes[id]) return;
    if (clean !== (notes[id]?.note || '')) unexported++;
    notes[id] = {...info, note: clean, vote: vote || notes[id]?.vote || '', tags: notes[id]?.tags || [],
      date: new Date().toISOString().slice(0, 10)};
    chrome.storage.local.set({[notesKey()]: notes});
  }
  function exportNotes() {
    const rows = [['Covidence ID', 'First author and year', 'Title', 'DOI', 'Vote', 'Tags', 'Note', 'Date']].concat(
      Object.values(notes).map(n => [n.covidenceId ? '#' + n.covidenceId : '', n.firstAuthorYear || '',
        n.title, n.doi ? 'https://doi.org/' + n.doi : '', n.vote, (n.tags || []).join('; '), n.note, n.date]));
    const csv = rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join(String.fromCharCode(13, 10));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + csv], {type: 'text/csv'}));
    a.download = `covidence-notes-review-${reviewId()}.csv`;
    a.click();
    unexported = 0;
  }

  // Leaving Covidence with notes not yet exported: the browser asks first.
  window.addEventListener('beforeunload', e => {
    if (unexported > 0) { exportNotes(); e.preventDefault(); e.returnValue = ''; }
  });

  function loadProtocol(cb) {
    chrome.storage.local.get(storageKey(), s => {
      protocol = s[storageKey()] || null;
      cb();
    });
  }

  // ---------- find studies on the page ----------
  const btnText = b => (b.innerText || b.value || '').trim();
  function findStudies() {
    const yesButtons = [...document.querySelectorAll('button, a, input[type=button]')]
      .filter(b => LABELS.yes.test(btnText(b)) && b.offsetParent !== null);
    return yesButtons.map(yes => {
      let box = yes.parentElement;
      while (box && !(box.innerText.length > 200
        && [...box.querySelectorAll('button, a')].some(b => LABELS.no.test(btnText(b))))) {
        box = box.parentElement;
      }
      if (!box) return null;
      const pick = re => [...box.querySelectorAll('button, a, input[type=button]')]
        .find(b => re.test(btnText(b)));
      return {box, no: pick(LABELS.no), maybe: pick(LABELS.maybe), yes};
    }).filter(Boolean);
  }

  // Title = first substantial line, abstract = longest paragraph.
  function parseStudy(box) {
    const lines = box.innerText.split('\n').map(l => l.trim())
      .filter(l => l && !/^(no|maybe|yes|include|exclude)$/i.test(l));
    const abstract = lines.reduce((a, b) => (b.length > a.length ? b : a), '');
    const title = lines.find(l => l.length > 20 && l !== abstract) || lines[0] || '';
    const meta = lines.filter(l => l !== title && l !== abstract && l.length < 200).slice(0, 3);
    return {title, abstract, meta};
  }

  // ---------- abstract headings ----------
  const LABELLED = /\b(background|introduction|objectives?|aims?|purpose|methods?|design|setting|participants|results?|findings|discussion|conclusions?|interpretation)\s*:/gi;
  const CUES = {
    // Background talk keeps a sentence in Intro.
    Intro: /\b(previous(ly)?|prior (studies|work)|recent years|has (gained|become|been)|have been|is (expected|increasingly|widely)|to (our|the best of our) knowledge|little is known|remains? (unclear|unknown)|however|gap|no (exclusive |previous )?(study|review)|aims? (of|to)|objective|purpose)\b/i,
    Methods: /\b(this (review|study|paper|scoping review|systematic review)|we (conducted|performed|searched|recruited|analy[sz]ed|used|included|reviewed|examine[ds]?)|(articles|studies|records|papers) (from|were|in)|databases?|pubmed|medline|embase|scopus|web of science|ieee|science ?direct|between (19|20)\d\d and (19|20)\d\d|retrospective|prospective|cohort|randomi[sz]ed|cross-sectional|systematic(ally)? search|participants were|data were|regression|interviews?|questionnaire|n ?= ?\d)/i,
    Results: /(\d+(\.\d+)?\s?%|p ?[<=>] ?0?\.\d|95% ?ci|odds ratio|hazard ratio|\b(or|hr|rr|auc)\b ?[=:]|we found|results (showed|show|indicate)|(was|were) (significantly )?associated|identified \d+|\d+ (studies|articles|patients|participants) (were|met))/i,
    Discussion: /\b(we conclude|in conclusion|conclusions?|our (work|findings|results|review|study) (highlights?|shows?|suggests?|demonstrates?)|these (findings|results)|implications?|future (research|studies|work)|further research|we aim|as such|finally|overall|in summary|this review (provides|offers|serves))\b/i
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));

  function structureAbstract(text) {
    if (!protocol?.headings || !text) return [{heading: '', text}];
    const labelled = [...text.matchAll(LABELLED)];
    if (labelled.length >= 2) {
      return labelled.map((m, i) => ({
        heading: m[1],
        text: text.slice(m.index + m[0].length, labelled[i + 1]?.index ?? text.length).trim()
      }));
    }
    const order = ['Intro', 'Methods', 'Results', 'Discussion'];
    const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [text];
    const n = sentences.length;
    let stage = 0;
    const parts = [];
    sentences.forEach((s, i) => {
      const pos = i / n;
      // Strongest cue wins, but the section can only move forward.
      let next = stage;
      if (CUES.Discussion.test(s) && pos >= 0.5) next = 3;
      else if (CUES.Results.test(s) && stage >= 1) next = 2;
      else if (CUES.Methods.test(s)
        && !(stage === 0 && CUES.Intro.test(s) && !/\bthis (review|study|paper)\b/i.test(s))) next = 1;
      if (i === n - 1 && stage < 3 && pos >= 0.6 && /\b(suggest|conclude|may|should|need)/i.test(s)) next = 3;
      stage = Math.max(stage, next);
      const name = order[stage];
      if (!parts.length || parts.at(-1).heading !== name) parts.push({heading: name, text: ''});
      parts.at(-1).text += s;
    });
    parts.guessed = true;
    return parts;
  }

  // ---------- keyword highlighting ----------
  function highlightGroups() {
    if (!protocol) return [];
    const fields = FRAMEWORKS[protocol.framework] || [];
    const groups = fields.map((label, i) => ({label, terms: protocol.terms?.[label], colour: COLOURS[i]}));
    groups.push({label: 'Search keywords', terms: protocol.keywords, colour: KEYWORD_COLOUR});
    groups.push({label: 'Exclude', terms: protocol.excludeTerms, colour: EXCLUDE_COLOUR});
    return groups.filter(g => (g.terms || '').trim());
  }

  function termsToRegex(raw) {
    const terms = (raw || '').split(/[,\n;]/).map(t => t.trim().replace(/^"|"$/g, '')).filter(Boolean);
    if (!terms.length) return null;
    const parts = terms.map(t => {
      const trunc = t.endsWith('*');
      const body = t.replace(/\*$/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      return `\\b${body}${trunc ? '\\w*' : '\\b'}`;
    });
    return new RegExp(`(${parts.join('|')})`, 'gi');
  }

  function highlight(text) {
    let html = esc(text);
    highlightGroups().forEach(g => {
      const re = termsToRegex(g.terms);
      if (!re) return;
      html = html.split(/(<[^>]+>)/).map(chunk =>
        chunk.startsWith('<') ? chunk
          : chunk.replace(re, `<mark class="cvs-u" style="background:transparent;outline:2px solid ${g.colour};text-decoration:none" title="${esc(g.label)}">$1</mark>`)
      ).join('');
    });
    return html;
  }

  // ---------- keyword-based recommendation ----------
  // Counts which framework fields appear in title + abstract, and any exclude words.
  function recommend(title, abstract) {
    const text = title + ' ' + abstract;
    const hits = re => (re ? (text.match(re) || []).length : 0);
    const fields = FRAMEWORKS[protocol.framework] || [];
    const withTerms = fields.filter(f => (protocol.terms?.[f] || '').trim());
    const matched = withTerms.filter(f => hits(termsToRegex(protocol.terms[f])) > 0);
    const kw = hits(termsToRegex(protocol.keywords));
    const exTitle = (title.match(termsToRegex(protocol.excludeTerms)) || []).length;
    const ex = hits(termsToRegex(protocol.excludeTerms));
    const found = re => [...new Set((text.match(re || /$^/) || []).map(w => w.toLowerCase()))].slice(0, 6).join(', ');
    const detail = withTerms.map(f => `${f}: ${found(termsToRegex(protocol.terms[f])) || '—'}`)
      .concat([`Search keywords: ${found(termsToRegex(protocol.keywords)) || '—'}`,
        `Exclude: ${found(termsToRegex(protocol.excludeTerms)) || '—'}`]);
    const why = [`${matched.length}/${withTerms.length} fields`, `${kw} keywords`, `${ex} exclude`].join(' · ');
    if (exTitle > 0 || (ex >= 2 && matched.length < withTerms.length)) return {d: 'No', why, detail};
    if (withTerms.length && matched.length === withTerms.length && kw >= 1) return {d: 'Yes', why, detail};
    if (matched.length >= 1 || kw >= 2) return {d: 'Maybe', why, detail};
    return {d: 'No', why, detail};
  }


  // ---------- local LLM recommendation (Ollama) ----------
  // Reviews whose human labels are the reference standard for testing Codex.
  // An LLM hint would bias those labels, so it can never be switched on there.
  const LLM_BLOCKED = [];  // add review IDs here to lock the LLM off
  const llmAllowed = () => !LLM_BLOCKED.includes(reviewId());
  const llmCache = {};
  // Editable part: her criteria. P setup can replace it per review (protocol.llmCriteria).
  const LLM_CRITERIA = `Q1 MSK: is it about a condition within musculoskeletal care (the scope of NDORMS)? This covers orthopaedics (osteoarthritis, joint replacement, shoulder, tendon and soft tissue conditions), trauma and fractures (not critical care), hand, plastic, reconstructive and maxillofacial surgery (including the facial muscles and bones, also when the AI is face recognition after facial plastic surgery), and peripheral nerve, paediatric orthopaedics and gait disorders such as cerebral palsy, rheumatology and autoimmune musculoskeletal disease, osteoporosis, sarcopenia, bone and soft tissue tumours, rehabilitation and sport (including movement rehabilitation after stroke, Parkinson's disease, multiple sclerosis, spinal cord and brain injury, and amputation, and the fitting, control and tuning of prostheses and orthoses), and musculoskeletal radiology. Methods-only work with no musculoskeletal condition is no, except methods for prosthesis or orthosis control (for example EMG movement classification for myoelectric control), which are yes even when tested only on healthy people. Conditions outside musculoskeletal care, such as cardiovascular, lung or bowel disease, are no. A study covering several conditions is yes if at least one of them is musculoskeletal (for example emergency radiology across eight conditions including hip fracture).
Q2 AI: does it develop, validate, evaluate or use an AI system, meaning a machine-based system that infers outputs such as predictions or decisions from input? Machine learning, deep learning, reinforcement learning, NLP, large language models and prediction models built with logistic or Cox regression count. Regression used only to report associations (odds or hazard ratios) is no. For a review, judge the studies it reviews: Q2 is yes if the review is about AI studies, and no only if the reviewed studies are not about AI.
Q3 TYPE: is it a primary quantitative, qualitative or mixed-methods study, an implementation report, or a review, published in a journal? Conference abstracts and papers, dissertations, preprints, books, editorials, letters, comments, errata and protocols without results are no. If it is a review, name the type in the reason (systematic review, scoping review, meta-analysis, narrative review) and end the reason with [tag: Review].
Judge each question on its own. A record can be MSK but not AI, or AI but not MSK.
Example: a deep learning model for eye disease is Q1 no, Q2 yes, Q3 yes. A Cox regression risk-factor cohort after knee replacement is Q1 yes, Q2 no, Q3 yes.`;
  // Fixed part: the answer format the box reads. Not editable.
  const LLM_HEAD = 'You screen titles and abstracts for a scoping review. Answer each of the three questions Q1, Q2 and Q3 in the criteria below about the record.';
  // Reason language is set per review in P step 4: 'zh' = Traditional Chinese with English terms, 'en' = English.
  const LLM_LANG = {
    zh: 'For each question answer "yes", "no" or "unsure" with one short reason (under 25 words) in Traditional Chinese (繁體中文, never simplified). RULE: every medical or method term in the reason MUST be followed by its English term in full-width brackets. Example reason: 研究關注慢性阻塞性肺病（COPD）和心衰竭（heart failure），不是肌肉骨骼疾病（musculoskeletal disease）. Example: 使用多變量回歸（multivariable regression）報告關聯（association），沒有建立 AI 系統（AI system）. A reason with no English in brackets is wrong.',
    en: 'For each question answer "yes", "no" or "unsure" with one short reason (under 25 words) in plain English.',
  };
  const llmLang = () => (protocol?.llmLang === 'en' ? 'en' : 'zh');
  const LLM_FORMAT_REST = `
For each question also give "quote": 3 to 12 words copied exactly, letter for letter, from the title or abstract that support your answer. Give a quote for "no" answers too (the words that show why it is no). Use "" only if no words in the record relate to the question.
If the abstract does not give enough information, answer "unsure". Never answer "no" when unsure.
If Q3 is "no", give "q3code": E3 conference abstract or paper, E4 dissertation, thesis, preprint, book or chapter, E5 editorial, letter, comment, note or opinion, E6 erratum or retraction, E7 published before 2018 or not in English. Otherwise "".
"is_review": true if the record is any kind of review (systematic, scoping, narrative, umbrella, meta-analysis), else false.
Reply only with JSON: {"q1":{"a":"","why":"","quote":""},"q2":{"a":"","why":"","quote":""},"q3":{"a":"","why":"","quote":""},"q3code":"","is_review":false}`;

  const llmCriteria = () => (protocol?.llmCriteria || '').trim() || LLM_CRITERIA;
  // Names come from the criteria lines "Q1 <name>:", so any review can use its own three questions.
  function llmNames() {
    const n = {q1: 'Q1', q2: 'Q2', q3: 'Q3'};
    llmCriteria().split('\n').forEach(l => {
      const m = l.match(/^\s*Q([123])[\s.:)]+([^:：]{1,25})[:：]/);
      if (m) n['q' + m[1]] = m[2].trim();
    });
    if (n.q3 === 'TYPE') n.q3 = '文章類型';
    return n;
  }

  const bilingual = why => /[（(][^）)]*[A-Za-z][^）)]*[）)]/.test(why);

  function askLLM(title, abstract) {
    const key = llmLang() + ':' + title.slice(0, 200);
    if (llmCache[key]) return Promise.resolve(llmCache[key]);
    return new Promise(res => {
      chrome.runtime.sendMessage({type: 'llm', system: [LLM_HEAD, llmCriteria(), LLM_LANG[llmLang()] + LLM_FORMAT_REST].join('\n'),
        user: `Title: ${title}\n\nAbstract: ${abstract || '(no abstract)'}`}, r => {
        if (!r || !r.ok) return res({error: r ? r.error : 'no reply'});
        try {
          let j = JSON.parse(r.text);
          const norm = a => (/^(yes|是)/i.test(a) ? 'yes' : /^(no|否|不)/i.test(a) ? 'no' : 'unsure');
          const fix = j0 => ['q1', 'q2', 'q3'].some(k => j0[k]?.why && !bilingual(j0[k].why));
          if (!r.retried && llmLang() === 'zh' && fix(j)) {
            // One more try: ask the model to rewrite only the reasons.
            return chrome.runtime.sendMessage({type: 'llm', system: 'Rewrite each "why" in this JSON. Keep the Traditional Chinese, and after every medical or method term add its English term in full-width brackets, e.g. 慢性阻塞性肺病（COPD）、多變量回歸（multivariable regression）. Do not change "a" or "quote". Reply only with the JSON.',
              user: JSON.stringify(j)}, r2 => {
              try { if (r2 && r2.ok) j = Object.assign(j, JSON.parse(r2.text)); } catch (e) {}
              finish();
            });
          }
          finish();
          function finish() {
          const qs = ['q1', 'q2', 'q3'].map(k => ({k, a: norm(String(j[k]?.a || '')), why: j[k]?.why || '', quote: String(j[k]?.quote || '').trim()}));
          // Same rule as the Codex prompt v3: any "no" excludes (first E code that applies); unsure counts as include.
          const d = qs.some(q => q.a === 'no') ? 'Exclude' : 'Include';
          const code = qs[0].a === 'no' ? 'E1' : qs[1].a === 'no' ? 'E2'
            : qs[2].a === 'no' ? (/^E[3-7]$/.test(String(j.q3code || '').trim()) ? String(j.q3code).trim() : 'E3–E7') : '';
          const unsure = qs.some(q => q.a === 'unsure');
          const review = j.is_review === true || String(j.is_review).toLowerCase() === 'true';
          llmCache[key] = {d, qs, code, unsure, review};
          res(llmCache[key]);
          }
        } catch (e) { res({error: 'could not read the model answer'}); }
      });
    });
  }

  const LLM_COLOURS = {q1: '#58a6ff', q2: '#d2a8ff', q3: '#7ee787'};

  // Wrap the model's quoted words inside the card so the evidence is visible in the text.
  function markEvidence(quote, colour, label, why = '', no = false) {
    const tryFind = q => {
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      const needle = q.toLowerCase();
      let node;
      while ((node = walker.nextNode())) {
        if (node.parentElement.closest('.cvs-criteria')) continue;
        if ([...document.querySelectorAll('.cvs-llm-mark')].some(m => m.dataset.k === label && m.contains(node))) continue;
        const i = node.data.toLowerCase().indexOf(needle);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + q.length);
        const mark = document.createElement('mark');
        mark.className = 'cvs-llm-mark';
        mark.dataset.k = label;
        mark.title = 'Local LLM evidence: ' + label;
        mark.style.cssText = `background:${colour}55;outline:2px solid ${colour};border-radius:3px`
          + (no ? `;text-decoration:line-through;text-decoration-color:${colour};text-decoration-thickness:2px` : '');
        if (no) mark.title += ' (why it is NO)';
        range.surroundContents(mark);
        return true;
      }
      return false;
    };
    // Keyword highlights can split the text, so fall back to shorter pieces of the quote.
    if (quote && quote.length >= 4) {
      if (tryFind(quote)) return;
      const words = quote.split(/\s+/);
      for (let n = words.length - 1; n >= 2; n--) {
        for (let s = 0; s + n <= words.length; s++) if (tryFind(words.slice(s, s + n).join(' '))) return;
      }
    }
    // No usable quote: box the English terms the reason names in brackets, e.g. （Medical Imaging Techniques）.
    const terms = [...String(why).matchAll(/[（(]([A-Za-z][^）)]{3,60})[）)]/g)].map(m => m[1].trim());
    for (const t of terms) if (tryFind(t)) return;
  }

  function showLLM(title, abstract) {
    const box = overlay.querySelector('#cvs-llm-part');
    if (!box || !protocol || protocol.llm !== true || !llmAllowed()) return;
    box.innerHTML = '<div class="cvs-small">Local LLM is reading…</div>';
    const shown = title;
    askLLM(title, abstract).then(r => {
      if (current && parseStudy(current.box).title !== shown) return;  // card already moved on
      if (r.error) {
        box.innerHTML = `<div class="cvs-small">Local LLM unavailable: ${esc(r.error)}.<br>Is Ollama running?</div>`;
        return;
      }
      const icon = a => (a === 'yes' ? '✅' : a === 'no' ? '❌' : '🟡');
      const colour = {Include: '#3fb950', Exclude: '#e5534b', Maybe: '#d4a72c'}[r.d];
      const name = llmNames();
      r.qs.forEach(q => markEvidence(q.quote, LLM_COLOURS[q.k], name[q.k], q.why, q.a === 'no'));
      box.innerHTML = `<div class="cvs-small">Local LLM (qwen2.5:14b) 推薦判斷</div>
        <div style="font-size:22px;font-weight:700;color:${colour}">${r.d}${r.code ? ' · ' + esc(r.code) : ''}</div>
        ${r.unsure && r.d === 'Include' ? '<div class="cvs-small">有 unsure，照規則先收</div>' : ''}
        ${r.review ? '<div class="cvs-small"><b style="background:#f0883e55;outline:2px solid #f0883e;border-radius:3px;padding:0 4px">🏷️ Review</b></div>' : ''}
        ${r.qs.map(q => `<div class="cvs-small" style="text-align:left;margin-top:6px">${icon(q.a)} <b style="background:${LLM_COLOURS[q.k]}55;outline:2px solid ${LLM_COLOURS[q.k]};border-radius:3px;padding:0 4px">${esc(name[q.k])}</b>：${esc(q.why)}</div>`).join('')}
        <div class="cvs-small" style="margin-top:6px">can be wrong · L 關掉</div>`;
    });
  }

  // One box. Local LLM on top when it is on; the keyword count shrinks to one line under it.
  function showRecommendation(title, abstract) {
    const box = overlay.querySelector('#cvs-rec');
    box.style.display = 'block';
    box.title = 'R = keyword count on/off · L = local LLM on/off';
    const llmOn = protocol.llm === true && llmAllowed();
    const kwOn = protocol.recommend !== false;
    if (!llmOn && !kwOn) {
      box.className = '';
      box.innerHTML = '<div class="cvs-small">Recommend: off (R / L)</div>';
      return;
    }
    box.className = llmOn ? 'cvs-with-llm' : '';
    const top = llmOn ? '<div id="cvs-llm-part"></div>' : '';
    if (!kwOn || llmOn) { box.innerHTML = top; return; }  // LLM on: keyword count hidden (R still works when the LLM is off)
    const r = recommend(title, abstract);
    const colour = {Yes: '#3fb950', No: '#e5534b', Maybe: '#d4a72c'}[r.d];
    const how = `<div class="cvs-how">
        Keyword count, not AI.<br>
        ✅ Yes = all parts found<br>
        🤔 Maybe = some found<br>
        ❌ No = exclude word, or nothing found<br><br>
        ${r.detail.map(esc).join('<br>')}
      </div>`;
    box.innerHTML = llmOn
      ? `${top}<div class="cvs-small cvs-kwline">關鍵字：<b style="color:${colour}">${r.d}</b> · ${esc(r.why)}</div>${how}`
      : `<div class="cvs-small">Keyword count</div>
      <div style="font-size:26px;font-weight:700;color:${colour}">${r.d}</div>
      <div class="cvs-small">${esc(r.why)}</div>${how}`;
  }

  // ---------- tags (keys 1-9), names set per review in P ----------
  const DEFAULT_TAGS = 'Discuss with team, Unsure MSK, Unsure AI, Key paper';
  const tagList = () => (protocol?.tags ?? DEFAULT_TAGS).split(',').map(t => t.trim()).filter(Boolean).slice(0, 9);
  function renderTags() {
    const wrap = overlay.querySelector('#cvs-tags');
    const nb = overlay.querySelector('#cvs-notebox');
    if (!wrap || !nb.dataset.info) return;
    const info = JSON.parse(nb.dataset.info);
    const on = notes[noteId(info.title)]?.tags || [];
    wrap.innerHTML = tagList().map((t, i) =>
      `<span class="cvs-tag${on.includes(t) ? ' on' : ''}" data-i="${i}">${i + 1} ${esc(t)}</span>`).join('');
    wrap.querySelectorAll('.cvs-tag').forEach(el => { el.onclick = () => toggleTag(Number(el.dataset.i)); });
  }
  function toggleTag(i) {
    const tag = tagList()[i];
    const nb = overlay.querySelector('#cvs-notebox');
    if (!tag || !nb.dataset.info) return;
    const info = JSON.parse(nb.dataset.info);
    const id = noteId(info.title);
    const old = notes[id] || {...info, note: '', vote: ''};
    const tags = (old.tags || []).includes(tag) ? old.tags.filter(t => t !== tag) : [...(old.tags || []), tag];
    notes[id] = {...old, ...info, note: old.note || nb.value.trim(), tags, date: new Date().toISOString().slice(0, 10)};
    unexported++;
    chrome.storage.local.set({[notesKey()]: notes});
    toast((tags.includes(tag) ? '🏷️ ' : 'Removed ') + tag);
    renderTags();
    if (tags.includes(tag) && protocol.covidenceTags !== false) addCovidenceTag(tag);
  }

  // Also put the tag on the study in Covidence: its "Add tag" button opens a sidebar
  // with the review's tags as checkboxes and an "Apply tags" button.
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function waitFor(fn, ms = 3000) {
    for (let t = 0; t < ms; t += 100) { const v = fn(); if (v) return v; await sleep(100); }
    return null;
  }
  // Read the review's own tag names: open one study's "Add tag" panel, read the boxes, close it.
  async function readCovidenceTags() {
    const btn = [...document.querySelectorAll('button')].find(b => /^add tags?$/i.test(btnText(b)));
    if (!btn) return [];
    btn.click();
    const sb = await waitFor(() => document.getElementById('study-list-tags-sidebar'));
    if (!sb) return [];
    await sleep(400);
    const names = [...sb.querySelectorAll('input[type=checkbox]')]
      .map(c => (c.closest('label') || c.parentElement).innerText.trim()).filter(Boolean);
    document.querySelector('[data-pendo-key="close-tags-sidebar"]')?.click();
    return names;
  }

  async function addCovidenceTag(tag) {
    if (!current) return;
    const btn = [...current.box.querySelectorAll('button')].find(b => /^add tags?$/i.test(btnText(b)));
    if (!btn) return toast('Covidence "Add tag" button not found, tag kept in the extension only');
    btn.click();
    const sb = await waitFor(() => document.getElementById('study-list-tags-sidebar'));
    if (!sb) return toast('Covidence tag panel did not open');
    const norm = t => t.trim().toLowerCase();
    const box = await waitFor(() => [...sb.querySelectorAll('input[type=checkbox]')]
      .find(c => norm((c.closest('label') || c.parentElement).innerText) === norm(tag)), 1500);
    const closeSb = () => document.querySelector('[data-pendo-key="close-tags-sidebar"]')?.click();
    if (!box) {
      closeSb();
      return toast(`Make the tag "${tag}" in Covidence once first (Add tag → type it → Apply), then it syncs`);
    }
    if (!box.checked) box.click();
    const apply = [...sb.querySelectorAll('button')].find(b => /^apply tags?$/i.test(btnText(b)));
    if (!apply) { closeSb(); return toast('Covidence "Apply tags" not found'); }
    apply.click();
    toast(`🏷️ ${tag} added in Covidence too`);
  }

  // ---------- DOI link and copy-for-Claude ----------
  const doiCache = {};
  function findDoi(title) {
    const fromPage = paperInfo(current.box, title).doi;
    if (fromPage) return Promise.resolve(fromPage);
    if (title in doiCache) return Promise.resolve(doiCache[title]);
    return new Promise(res => chrome.runtime.sendMessage({type: 'doi', title}, r => {
      doiCache[title] = (r && r.doi) || '';
      res(doiCache[title]);
    }));
  }
  function showDoi(title, meta) {
    const el = card.querySelector('#cvs-doi');
    if (!el) return;
    findDoi(title).then(doi => {
      if (!card.contains(el)) return;
      el.innerHTML = doi
        ? `<a href="https://doi.org/${esc(doi)}" target="_blank">doi.org/${esc(doi)}</a>`
        : `<a href="https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(title)}" target="_blank">DOI not found, search PubMed</a>`;
    });
  }
  // C: copy title, authors, journal and DOI link, ready to paste to Claude.
  function copyForClaude() {
    if (!current) return;
    const {title, meta} = parseStudy(current.box);
    findDoi(title).then(doi => {
      const text = [meta.join(' · '), title, doi ? 'https://doi.org/' + doi : 'DOI not found'].join('\n');
      navigator.clipboard.writeText(text).then(() => toast('Copied: title, authors, DOI'), () => toast('Copy failed'));
    });
  }

  // ---------- protocol setup form ----------
  function showSetup() {
    const p = protocol || {framework: 'PCC', raw: '', headings: true};
    card.style.transform = 'none';
    card.style.opacity = 1;
    card.innerHTML = `
      <h2>Screening protocol, review ${esc(reviewId())}</h2>
      <p class="cvs-meta">Saved for this review only.</p>
      <label>1. Question framework</label>
      <select id="cvs-fw">${Object.keys(FRAMEWORKS).map(f =>
        `<option value="${f}" ${f === p.framework ? 'selected' : ''}>${f} (${FRAMEWORKS[f].join(', ')})</option>`).join('')}</select>
      <label>2. Upload your protocol (.docx), or paste the whole protocol below</label>
      <p class="cvs-meta">In Word press Ctrl+A, Ctrl+C, then paste here. It picks out the framework table, Inclusion / Exclusion lists and the Boolean search string, and ignores the rest.</p>
      <input type="file" id="cvs-file" accept=".docx">
      <textarea id="cvs-raw" rows="8">${esc(p.raw || '')}</textarea>
      <p><button id="cvs-extract" style="background:#5b7bd5">Extract keywords →</button></p>
      <div id="cvs-review"></div>
      <p><button id="cvs-export" style="background:#888">Export my notes (CSV)</button></p>`;
    card.querySelector('#cvs-export').onclick = exportNotes;
    const review = card.querySelector('#cvs-review');

    function showReview(terms, keywords, excludeTerms) {
      const fw = card.querySelector('#cvs-fw').value;
      review.innerHTML = `
        <label>3. Check the highlight words (edit freely, comma separated, * = truncation)</label>
        ${FRAMEWORKS[fw].map((f, i) => `
          <label><span class="cvs-dot" style="background:${COLOURS[i]}"></span>${esc(f)}</label>
          <textarea data-field="${esc(f)}" rows="2">${esc(terms[f] || '')}</textarea>`).join('')}
        <label><span class="cvs-dot" style="background:${KEYWORD_COLOUR}"></span>Search keywords</label>
        <textarea id="cvs-keywords" rows="2">${esc(keywords || '')}</textarea>
        <label><span class="cvs-dot" style="background:${EXCLUDE_COLOUR}"></span>Exclude words</label>
        <textarea id="cvs-exclude-terms" rows="2">${esc(excludeTerms || '')}</textarea>
        <label><input type="checkbox" id="cvs-headings" ${p.headings !== false ? 'checked' : ''}>
          Add Intro / Methods / Results / Discussion headings</label>
        <label><input type="checkbox" id="cvs-recommend" ${p.recommend !== false ? 'checked' : ''}>
          Show a recommended decision (from keyword matches)</label>
        ${llmAllowed() ? `<label><input type="checkbox" id="cvs-llm-on" ${p.llm === true ? 'checked' : ''}>
          Ask the local LLM (Ollama, on this computer) for MSK / AI / type</label>`
          : '<p class="cvs-small">Local LLM is locked off in this review (Codex reference standard).</p>'}
        <label>4. What the local LLM checks (saved for this review only)</label>
        <p class="cvs-meta">Write three questions, each starting with its own label, e.g. "Q1 MSK:", "Q2 AI:", "Q3 TYPE:". The word after Q1/Q2/Q3 becomes the label in the box, so another review can use other questions, e.g. "Q1 Children:". Put the include and exclude rules in each question. Or load a .md / .txt file of your criteria.</p>
        <input type="file" id="cvs-llm-file" accept=".md,.txt">
        <textarea id="cvs-llm-criteria" rows="10">${esc((p.llmCriteria || '').trim() || LLM_CRITERIA)}</textarea>
        <p><button id="cvs-llm-reset" style="background:#888">Reset to the pilot protocol default</button></p>
        <label>Reason language
          <select id="cvs-llm-lang">
            <option value="zh" ${p.llmLang !== 'en' ? 'selected' : ''}>繁體中文 + English terms</option>
            <option value="en" ${p.llmLang === 'en' ? 'selected' : ''}>English</option>
          </select></label>
        <label>5. Tags (comma separated, up to 9; keys 1–9 or click to tag a paper)</label>
        <textarea id="cvs-tags-list" rows="2">${esc(p.tags ?? DEFAULT_TAGS)}</textarea>
        <button type="button" id="cvs-tags-load">Load my tags from Covidence</button>
        <label><input type="checkbox" id="cvs-cov-tags" ${p.covidenceTags !== false ? 'checked' : ''}>
          Also add the tag in Covidence (the tag must already exist there with the same name)</label>
        <p><button id="cvs-save" style="background:#3fb950">Save and start screening</button></p>`;
      review.querySelector('#cvs-save').onclick = save;
      review.querySelector('#cvs-tags-load').onclick = async () => {
        const names = await readCovidenceTags();
        if (!names.length) return toast('No tags found. Open a review page with studies first.');
        review.querySelector('#cvs-tags-list').value = names.slice(0, 9).join(', ');
        toast(`Loaded ${names.length} tag(s) from Covidence. Press Save.`);
      };
      review.querySelector('#cvs-llm-reset').onclick = () => { review.querySelector('#cvs-llm-criteria').value = LLM_CRITERIA; };
      review.querySelector('#cvs-llm-file').onchange = async e => {
        const f = e.target.files[0];
        if (f) review.querySelector('#cvs-llm-criteria').value = await f.text();
      };
      review.scrollIntoView({behavior: 'smooth'});
    }

    card.querySelector('#cvs-file').onchange = async e => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        card.querySelector('#cvs-raw').value = await docxToText(file);
        card.querySelector('#cvs-extract').click();
      } catch (err) {
        card.querySelector('#cvs-raw').value = 'Could not read this file (' + err.message + '). Please paste instead.';
      }
    };

    card.querySelector('#cvs-extract').onclick = () => {
      const fw = card.querySelector('#cvs-fw').value;
      const parsed = parseProtocol(card.querySelector('#cvs-raw').value, fw);
      const terms = {};
      FRAMEWORKS[fw].forEach(f => { terms[f] = shortenTerms(extractTerms(parsed[f].include)); });
      const exclude = extractTerms(
        [...FRAMEWORKS[fw].map(f => parsed[f].exclude), parsed.general.exclude].join('\n'));
      const search = parsed.search
        .replace(/\b(AND|OR|NOT)\b/g, ',').replace(/\[[^\]]*\]|"|[{}]/g, ' ');
      const keywords = [extractTerms(search), extractTerms(parsed.general.include)]
        .filter(Boolean).join(', ');
      showReview(terms, keywords, exclude);
    };
    if (p.terms) showReview(p.terms, p.keywords, p.excludeTerms);

    function save() {
      const terms = {};
      card.querySelectorAll('[data-field]').forEach(t => { terms[t.dataset.field] = t.value; });
      protocol = {
        framework: card.querySelector('#cvs-fw').value,
        raw: card.querySelector('#cvs-raw').value,
        terms,
        keywords: card.querySelector('#cvs-keywords').value,
        excludeTerms: card.querySelector('#cvs-exclude-terms').value,
        headings: card.querySelector('#cvs-headings').checked,
        recommend: card.querySelector('#cvs-recommend').checked,
        llm: llmAllowed() && !!card.querySelector('#cvs-llm-on')?.checked,
        llmCriteria: card.querySelector('#cvs-llm-criteria').value.trim() === LLM_CRITERIA.trim()
          ? '' : card.querySelector('#cvs-llm-criteria').value,
        llmLang: card.querySelector('#cvs-llm-lang').value,
        tags: card.querySelector('#cvs-tags-list').value,
        covidenceTags: card.querySelector('#cvs-cov-tags').checked
      };
      Object.keys(llmCache).forEach(k => delete llmCache[k]);  // new criteria, ask again
      chrome.storage.local.set({[storageKey()]: protocol}, render);
    }
    card.scrollTop = 0;
  }

  // ---------- swipe UI ----------
  let overlay, card, current, busy = false;
  const voteHistory = [];  // votes cast in this session, newest last

  function criteriaBox() {
    if (!protocol.raw) return '';
    return `<details class="cvs-criteria"><summary>Criteria (${esc(protocol.framework)}), click to show</summary>
      <div style="white-space:pre-wrap">${esc(protocol.raw)}</div></details>`;
  }

  function legend() {
    overlay.querySelector('#cvs-legend').innerHTML = highlightGroups()
      .map(g => `<span style="background:transparent;color:#eee;outline:2px solid ${g.colour}">${esc(g.label)}</span>`).join('')
      + (protocol.llm === true && llmAllowed()
        ? ' <small>LLM：</small>' + Object.entries(llmNames())
          .map(([k, n]) => `<span style="background:${LLM_COLOURS[k]}55;color:#eee;outline:2px solid ${LLM_COLOURS[k]}">${esc(n)}</span>`).join('')
        : '')
      + ' <small>← No · → Yes · ←+→ Maybe · N note · 1–9 tags · C copy + DOI · R keyword · L LLM · P protocol · Ctrl+Z undo</small>';
  }

  function toast(msg) {
    const t = overlay?.querySelector('#cvs-toast');
    if (!t) return;
    t.textContent = msg;
    t.style.opacity = 1;
    clearTimeout(t.timer);
    t.timer = setTimeout(() => { t.style.opacity = 0; }, 3000);
  }

  // Left bar: screened this session vs still waiting on this page.
  function progress(left) {
    const wrap = overlay.querySelector('#cvs-progress');
    wrap.title = 'Click to turn on / off';
    wrap.classList.toggle('cvs-off', protocol.progress === false);
    // Covidence shows 25 per page and refills it, so prefer its own total,
    // the "Screen references 45" tab, over the page count.
    const tab = [...document.querySelectorAll('a, button, li, span, div')]
      .filter(el => !overlay.contains(el) && el.children.length < 4)
      .map(el => (el.innerText || '').match(/screen references\s*\(?\s*(\d+)/i))
      .find(Boolean);
    if (tab) left = Number(tab[1]);
    const done = voteHistory.length, total = done + left;
    overlay.querySelector('#cvs-done-n').textContent = done + ' done';
    overlay.querySelector('#cvs-left-n').textContent = left;
    overlay.querySelector('#cvs-fill').style.height = (total ? (100 * done / total) : 0) + '%';
  }

  function toggleSetting(key, label) {
    if (!protocol) return;
    protocol[key] = protocol[key] === false;
    chrome.storage.local.set({[storageKey()]: protocol});
    toast(label + (protocol[key] ? ' on' : ' off'));
    render();
  }

  function render() {
    if (!protocol) return showSetup();
    legend();
    const studies = findStudies();
    current = studies[0];
    progress(studies.length);
    card.style.transition = 'none';
    card.style.transform = 'scale(.94)';
    card.style.opacity = 0;
    void card.offsetWidth;  // apply the start state before animating
    card.style.transition = '';
    card.style.transform = 'none';
    card.style.opacity = 1;
    if (!current) {
      overlay.querySelector('#cvs-rec').style.display = 'none';
      card.innerHTML = '<p>No more studies on this page. Press Esc, load the next page, then press S.</p>';
      return;
    }
    const {title, abstract, meta} = parseStudy(current.box);
    const parts = structureAbstract(abstract);
    showRecommendation(title, abstract);
    setTimeout(() => showDoi(title, meta), 0);
    showLLM(title, abstract);
    card.innerHTML = `
      ${criteriaBox()}
      <div class="cvs-meta">${studies.length} left on this page · ${esc(meta.join(' · '))} · <span id="cvs-doi">DOI…</span></div>
      <h2>${highlight(title)}</h2>
      ${parts.map(p => `${p.heading ? `<h3>${esc(p.heading)}</h3>` : ''}<p>${highlight(p.text.trim())}</p>`).join('')}
      ${parts.guessed ? '<div class="cvs-note">Headings are guessed from wording, check before relying on them.</div>' : ''}`;
    const prev = notes[noteId(title)];
    const noteBox = overlay.querySelector('#cvs-notebox');
    noteBox.value = prev?.note || '';
    noteBox.placeholder = prev?.vote ? `Last time: ${prev.vote.toUpperCase()} (${prev.date})` : 'Note: why? (N to type, Enter to finish)';
    noteBox.dataset.info = JSON.stringify(paperInfo(current.box, title));
    renderTags();
    card.scrollTop = 0;
  }

  function vote(v) {
    if (v === 'close') return close();
    if (!protocol || !current || busy || !current[v]) return;
    busy = true;
    voteHistory.push({vote: v, title: parseStudy(current.box).title, box: current.box});
    const nb = overlay.querySelector('#cvs-notebox');
    saveNote(JSON.parse(nb.dataset.info || '{}'), nb.value, v);
    nb.blur();
    card.style.transform = {
      no: 'translateX(-120%) rotate(-12deg)',
      yes: 'translateX(120%) rotate(12deg)',
      maybe: 'translateY(60%)'
    }[v];
    card.style.opacity = 0;
    current[v].click();
    toast({no: '✗ No', yes: '✓ Yes', maybe: '? Maybe'}[v] + ' saved');
    setTimeout(() => { busy = false; render(); }, 700);
  }

  // Ctrl+Z: click Covidence's own Undo if it shows one, otherwise say where the vote went.
  function undo() {
    const last = voteHistory.pop();
    if (!last) return toast('Nothing to undo');
    const visible = b => b.offsetParent !== null;
    const undoBtn = [...document.querySelectorAll('button, a')]
      .find(b => /^undo\b/i.test(btnText(b)) && visible(b) && !overlay.contains(b));
    if (undoBtn) {
      undoBtn.click();
      toast(`Undone: ${last.vote.toUpperCase()} on "${last.title.slice(0, 60)}"`);
      setTimeout(render, 900);
      return;
    }
    if (document.body.contains(last.box)) {
      const change = [...last.box.querySelectorAll('button, a')]
        .find(b => /^(undo|change|edit)( vote)?$/i.test(btnText(b)));
      if (change) {
        change.click();
        toast(`Vote reopened for "${last.title.slice(0, 60)}"`);
        setTimeout(render, 900);
        return;
      }
    }
    voteHistory.push(last);
    toast(`No undo button found. "${last.title.slice(0, 50)}" was ${last.vote.toUpperCase()}, change it in Covidence.`);
  }

  function open() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'cvs-overlay';
    overlay.innerHTML = `
      <div id="cvs-card"></div>
      <textarea id="cvs-notebox" rows="1"></textarea>
      <div id="cvs-tags"></div>
      <div id="cvs-bar">
        <button data-v="no" style="background:#e5534b">← No</button>
        <button data-v="maybe" style="background:#d4a72c">←+→ Maybe</button>
        <button data-v="yes" style="background:#3fb950">Yes →</button>
      </div>
      <button id="cvs-close" data-v="close" title="Close (Esc)">✕</button>
      <button id="cvs-protocol" data-v="protocol" title="Edit protocol (P)">Protocol</button>
      <div id="cvs-legend"></div>
      <div id="cvs-toast"></div>
      <div id="cvs-rec"></div>
      <div id="cvs-progress">
        <div id="cvs-done-n" title="Screened this session"></div>
        <div id="cvs-track"><div id="cvs-fill"></div></div>
        <div id="cvs-left-n"></div><div class="cvs-small">to go</div>
      </div>`;
    document.body.appendChild(overlay);
    card = overlay.querySelector('#cvs-card');
    overlay.onclick = e => {
      if (e.target.closest('#cvs-progress')) return toggleSetting('progress', 'Progress');
      const btn = e.target.closest('#cvs-bar button, #cvs-close, #cvs-protocol');
      if (!btn) return;
      if (btn.dataset.v === 'protocol') showSetup();
      else vote(btn.dataset.v);
    };

    // Finger swipe on touchscreens only. Mouse drag stays free for selecting text.
    let x0 = null, y0 = null;
    card.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'touch' || /input|textarea|select|button|summary/i.test(e.target.tagName)) return;
      x0 = e.clientX;
      y0 = e.clientY;
    });
    card.addEventListener('pointermove', e => {
      if (x0 !== null && current) {
        card.style.transform = `translateX(${e.clientX - x0}px) rotate(${(e.clientX - x0) / 25}deg)`;
      }
    });
    card.addEventListener('pointerup', e => {
      if (x0 === null) return;
      const dx = e.clientX - x0, dy = e.clientY - y0;
      x0 = null;
      if (dx < -120) vote('no');
      else if (dx > 120) vote('yes');
      else if (Math.abs(dy) > 120 && Math.abs(dy) > Math.abs(dx)) vote('maybe');
      else card.style.transform = 'none';
    });
    const nb = overlay.querySelector('#cvs-notebox');
    nb.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); nb.blur(); }
      if (e.key === 'Escape') nb.blur();
    });
    nb.addEventListener('blur', () => saveNote(JSON.parse(nb.dataset.info || '{}'), nb.value));
    loadNotes(() => loadProtocol(render));
  }

  function close() {
    if (unexported > 0) {
      exportNotes();
      alert('Your notes were saved to Downloads as a CSV.');
    }
    overlay?.remove();
    overlay = null;
  }

  let pendingArrow = null;

  // Touchpad: two-finger swipe left = No, right = Yes (wheel deltaX).
  let wheelSum = 0, wheelLock = false, wheelReset;
  document.addEventListener('wheel', e => {
    if (!overlay || !current || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();  // also stops Chrome's swipe back / forward
    if (wheelLock) return;
    wheelSum += e.deltaX;
    clearTimeout(wheelReset);
    wheelReset = setTimeout(() => { wheelSum = 0; }, 250);
    if (Math.abs(wheelSum) > 120) {
      vote(wheelSum > 0 ? 'no' : 'yes');
      wheelSum = 0;
      wheelLock = true;
      setTimeout(() => { wheelLock = false; }, 1000);
    }
  }, {passive: false});

  // Touchpad: two-finger tap = right click on Windows = Maybe.
  // Skipped while text is selected, so right-click → Copy still works.
  document.addEventListener('contextmenu', e => {
    if (!overlay || !current || String(window.getSelection()).trim()) return;
    if (/input|textarea|select/i.test(e.target.tagName)) return;
    e.preventDefault();
    vote('maybe');
  });

  document.addEventListener('keydown', e => {
    if (/input|textarea|select/i.test(e.target.tagName) || e.target.isContentEditable) return;
    if (!overlay) {
      if (e.key === 's' || e.key === 'S') open();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      return undo();
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'p' || e.key === 'P') return showSetup();
    if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) return copyForClaude();
    if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) return toggleTag(Number(e.key) - 1);
    if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      return overlay.querySelector('#cvs-notebox').focus();
    }
    if (e.key === 'r' || e.key === 'R') return toggleSetting('recommend', 'Recommendation');
    if (e.key === 'l' || e.key === 'L') {
      if (!llmAllowed()) return toast('Local LLM is locked off in this review');
      protocol.llm = protocol.llm !== true;
      chrome.storage.local.set({[storageKey()]: protocol});
      toast('Local LLM ' + (protocol.llm ? 'on' : 'off'));
      return render();
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // Left + right pressed together (within 200 ms) = Maybe.
      e.preventDefault();
      if (e.repeat) return;
      const side = e.key === 'ArrowLeft' ? 'no' : 'yes';
      if (pendingArrow && pendingArrow.side !== side) {
        clearTimeout(pendingArrow.timer);
        pendingArrow = null;
        return vote('maybe');
      }
      if (pendingArrow) return;
      pendingArrow = {side, timer: setTimeout(() => { pendingArrow = null; vote(side); }, 200)};
      return;
    }
    const v = {ArrowUp: 'maybe', ArrowDown: 'maybe', Escape: 'close'}[e.key];
    if (v) {
      e.preventDefault();
      vote(v);
    }
  });
})();
