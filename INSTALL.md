# Covidence Swipe Screener: how to install it

Thank you for trying the screener.  
It shows one Covidence record at a time on a clean card, highlights your protocol words, and lets you vote with a key or a swipe.  
Your votes are made in Covidence as usual, so nothing changes for the rest of the team.

## 1. Install the extension (about 5 minutes)

1. Go to https://github.com/Iressa8655/covidence-swipe-screener and click **Code → Download ZIP**, then unzip the file.
2. In Chrome, open `chrome://extensions` (in Edge, `edge://extensions`).
3. Switch on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder that contains `manifest.json`.
5. Open your review in Covidence, go to **Title and abstract screening**, and press **S**.

The extension is not on the Chrome Web Store yet, which is why it is loaded in developer mode.

## 2. Set it up for your review (about 2 minutes, once per review)

1. Press **P** to open the protocol settings.
2. Add your own framework words (for example Population, Concept, Context), so they are highlighted.
3. In step 4, paste **your own** eligibility criteria if you use the local AI helper. Otherwise it will use our musculoskeletal criteria.
   Under it, choose the **Reason language**: English, or Traditional Chinese with English terms (the default).
4. In step 5, click **Load my tags from Covidence**, so the tag buttons match your review's tags, then press **Save**.

## 3. Keys

| Action | Key |
|---|---|
| Exclude / Include | ← / → |
| Maybe | ← and → together, or ↑ / ↓ |
| Write a note | N, then Enter |
| Add a tag (also added in Covidence) | 1 to 9 |
| Copy the record and DOI | C |
| Local AI helper on / off | L |
| Keyword count on / off | R |
| Protocol settings | P |
| Undo | Ctrl + Z |

## 4. Optional: the local AI helper (about 20 minutes)

The helper reads each title and abstract and suggests Include or Exclude, with a reason and the words it relied on.  
It runs entirely on your own computer, so no records leave your machine.  
You need roughly 16 GB of RAM and about 9 GB of free disk space.

1. Install Ollama from https://ollama.com/download.
2. Open PowerShell and download the model:
   `ollama pull qwen2.5:14b`
3. Allow the extension to talk to Ollama, then restart Ollama:
   `[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "chrome-extension://*", "User")`
4. Back in Covidence, press **L**.

Please treat its suggestion as a second opinion only.  
It can be wrong, and the decision is always yours.

## 5. Updating and help

To update, download the ZIP again, replace the files, and press the 🔄 reload button on the extension card in `chrome://extensions`.  
If anything does not work, I would be very happy to help, so please do let me know.
