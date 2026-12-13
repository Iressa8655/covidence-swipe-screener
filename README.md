# Screening papers is fun, just like Tinder (or Anki, if you like)

![Screening card with protocol keywords highlighted](docs/preview.png)

▶️ [Watch the 2-minute tutorial](docs/tutorial.mp4) · 🎬 [Watch the 1-minute demonstration](docs/demo.mp4)

Dating apps? ❌  
Research databases? ✅

POV: you're a PhD student, and the only thing you swipe left and right on is research papers. 😂

- 👈 **Swipe left** if it doesn't meet your inclusion criteria.
- 👉 **Swipe right** if it's relevant to your research question.
- 🤔 **Tap** if you're not sure yet. That's a Maybe, not a situationship.

It's not ghosting. It's screening. 👀

Who needs Tinder when you've got hundreds of abstracts to screen for your scoping review?
So I made a little Chrome extension for [Covidence](https://www.covidence.org/) that makes title and abstract screening feel a bit less like an endless academic situationship. 🚀

> **It only helps you read. It never decides for you.**  
> Every Yes, No and Maybe is your own call, saved through Covidence's own buttons.  
> The "recommended decision" is a simple keyword count, not an AI model, and it can be wrong.

## What it does

Hundreds of abstracts, the same criteria every time.
This makes each one quicker to scan.

- **One paper at a time** on a clean card, with the criteria one click away.
- **Your protocol words highlighted** in a colour per framework field (for example Population, Concept and Context).
- **Abstracts split into Intro, Methods, Results and Discussion**, so you can jump to the part that decides eligibility.
- **Fast decisions** with a swipe, a key or a touchpad gesture.

## Install

A one-page guide for colleagues, including the optional local AI helper, is in [INSTALL.md](INSTALL.md).

The extension is not on the Chrome Web Store yet, so you load it in developer mode.

1. Click **Code → Download ZIP** on this page and unzip it, or `git clone` the repository.
2. Open `chrome://extensions` in Chrome (Edge works too, at `edge://extensions`).
3. Switch on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder, the one that contains `manifest.json`.
5. To update later, replace the files and press 🔄 **reload** on the extension card.

## Use

1. Open your review in Covidence and go to **Title and abstract screening**.
2. Press **S** to open the swipe card.
3. The first time in each review, set up your protocol (see below).
4. Screen.

| Action | Keyboard | Touchpad | Touchscreen |
|---|---|---|---|
| **No** | ← | two-finger swipe left | swipe left |
| **Yes** | → | two-finger swipe right | swipe right |
| **Maybe** | ← and → together, or ↑ / ↓ | two-finger tap | swipe up or down |
| Write a note on this paper | N, then Enter | | |
| Undo last vote | Ctrl + Z | | |
| Edit protocol | P, or the **Protocol** tab on the right | | |
| Keyword count on / off | R | | |
| Local LLM on / off | L | | |
| Tags 1–9 (synced to Covidence tags) | 1–9 | | |
| Copy record + DOI | C | | |
| Close | Esc, or ✕ top right | | |

- **Notes.** Press N and write why you chose Maybe (or anything else). Notes save automatically when you vote or press Enter, and show again if the paper comes back. The CSV lists each paper's Covidence ID, first author and year, title, DOI link, vote and note. Closing the card downloads it for you, the browser warns you if you leave Covidence with unexported notes, and the Protocol page has an export button too. Notes stay in your browser and are not sent to Covidence.
- Dragging with the mouse selects text and never casts a vote.
- The bar on the left shows how many papers you have screened and how many are left on this page. Click it to hide it.
- Ctrl + Z uses Covidence's own Undo button when one is shown. If Covidence offers none, it tells you which paper to change by hand.

## Set up your protocol

Each Covidence review keeps its own protocol, stored only in your browser.

1. **Choose the question framework.** The options match Covidence: PICOS, PECOS, SPIDER, PICo, PCC, SPICE or Other.
2. **Upload your protocol as a `.docx`**, or open it in Word, press Ctrl + A then Ctrl + C, and paste it into the box.
   The extension reads only what it needs and ignores background and methods text.
   - lines or table rows that start with a field name, such as `Population`, `Concept` or `Context`
   - `Inclusion` and `Exclusion` lists
   - Boolean search lines, such as `(deep learning OR machine learning) AND fracture`
3. **Click Extract keywords** and check the words it found.
   Long phrases are shortened to terms that appear in abstracts, for example `radiologist*`.
   Edit anything you like. Separate terms with commas, and use `*` for truncation.
4. **Save and start screening.**

| Colour | Meaning |
|---|---|
| Yellow, blue, green, purple, orange | framework fields, in order |
| Pink | search string and inclusion keywords |
| Red | exclusion words |

## Local LLM recommendation (optional)

The recommendation box can also ask an open-source model running **on your own computer** (Ollama, `qwen2.5:14b`) three questions about each record. Its verdict sits on top; the keyword count shrinks to one line underneath.
It shows ✅ / 🟡 / ❌ with a one-line reason for each, and an overall verdict. Any ❌ gives **Exclude**, all ✅ gives **Include**, otherwise **Maybe**.
Nothing is sent outside your computer.

1. Install [Ollama](https://ollama.com/download) and run `ollama pull qwen2.5:14b` (about 9 GB; needs roughly 16 GB RAM).
2. Set the user environment variable `OLLAMA_ORIGINS` to `chrome-extension://*`, then restart Ollama.
3. Reload the extension, open the protocol (P) and tick **Ask the local LLM**, or press **L** on a card.

**Tags.** Under the note box are your tags, for example *Discuss with team*. Press 1–9 or click one to switch it on or off. Set your own tag names per review in the protocol (P), step 5. Tags go into the exported CSV. If **Also add the tag in Covidence** is ticked, turning a tag on also ticks the same tag in Covidence's own tag panel and applies it; the tag has to exist in Covidence first, with the same name. Turning a tag off removes it from the extension only.

Each card shows a DOI link. Covidence does not show the DOI, so it is looked up by title in CrossRef; if there is no exact match, the link searches PubMed instead.

The words the model used as evidence are outlined in the abstract, in the colour of each question.

**Your own criteria.** In the protocol (P), step 4 holds the three questions the model answers, saved per review. Start each with a label, for example `Q1 MSK:`, `Q2 AI:`, `Q3 TYPE:`; the label shows in the box, so another review can ask different questions. You can also load a `.md` or `.txt` file, or reset to the default.

It takes about 10 seconds per record and it can be wrong.
To lock it off in a review (for example one whose human labels must stay independent), add the review ID to `LLM_BLOCKED` in `content.js`.

**Keys.** ← No · → Yes · ←+→ Maybe · N note · 1–9 tag the paper · C copy title, authors and DOI link (paste it to Claude) · R keyword count · L local LLM · P protocol · Ctrl+Z undo.

## The recommended decision

The box in the bottom right suggests Yes, Maybe or No.
Hover over it to see how it was reached and which words matched.

- **No** if an exclusion word is in the title, or there are two or more exclusion words and not every field matched.
- **Yes** if every framework field matched and at least one search keyword appears.
- **Maybe** if at least one field matched or two search keywords appear.
- Otherwise **No**.

It cannot understand meaning, so treat it as a hint, never as the decision.

## Privacy

- Nothing leaves your browser. There is no server and no tracking.
- Your protocol is saved with `chrome.storage.local`, one entry per Covidence review.
- The extension runs only on `app.covidence.org`.

## Limitations

- Not affiliated with or endorsed by Covidence.
- It reads the Covidence page layout, which may change. If the card shows no studies, please open an issue.
- Section headings are guessed from wording when the abstract has no labels, and the card says so.

## Licence

MIT

---

Tag a PhD student who needs this in their life. 😂

`#PhDLife` `#ScopingReview` `#SystematicReview` `#ResearchTools`
