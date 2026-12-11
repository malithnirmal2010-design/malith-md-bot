# Malith-MD — WhatsApp Bot

**Bot එකේ නම:** Malith-MD
**Owner:** Malith Nirmal
**Version:** 2.0.0

Baileys (WhatsApp Web multi-device) පාවිච්චි කරලා හදපු public WhatsApp bot එකක්. අනිත් අයට site එකෙන් pair කරගන්න පුළුවන්. Commands 41ක් තියෙනවා — Main 7, Group 31, Tools 3. Download commands අයින් කරලා තියෙන්නේ — free host එකේ ඒවා වැඩ කරන්නේ නැති නිසා. ඒ වෙනුවට antiedit, antidelete, view-once (vv) තියෙනවා.

---

## ⚠️ මුලින්ම කියවන්න — වැදගත්!

- **ඔබේ main WhatsApp number එක bot එකට පාවිච්චි කරන්න එපා.** අලුත් number එකක් / දෙවැනි number එකක් පාවිච්චි කරන්න.
- WhatsApp bot (Baileys) කියන්නේ WhatsApp එකේ official විදිය නෙවෙයි — **number එක ban වෙන්න පුළුවන්.** මේ risk එක තේරුම් අරගෙන පාවිච්චි කරන්න.
- **`session/` folder එකයි, `creds.json` එකයි කාටවත් දෙන්න එපා.** ඒවා දුන්නොත් ඒ කෙනාට ඔබේ WhatsApp account එකට ඇතුළු වෙන්න පුළුවන්.
- Free hosting වල bot එක 100% වෙලාවම online තියෙන්නේ නැහැ — host එක sleep වුණොත් bot එකත් off වෙනවා.

---

## 1. අවශ්‍ය දේවල්

- Node.js 18 හෝ ඊට වැඩි (PC එකේ / phone එකේ Termux වල)
- GitHub account එකක් (free)
- Koyeb හෝ Render account එකක් (free — deploy කරන්න)
- WhatsApp තියෙන phone එකක් (pair කරන්න)

---

## 2. Phone එකේ / PC එකේ run කරන විදිය

### පියවර 1 — Code එක ගන්න

```bash
git clone <ඔබේ GitHub repo link එක>
cd malith-md-bot
```

### පියවර 2 — Install කරන්න

```bash
npm install
```

### පියවර 3 — Owner number එක දාන්න

`config.js` file එක open කරලා `ownerNumber` එකට ඔබේ number එක දාන්න — country code එකත් එක්ක, `+` නැතුව. උදාහරණයක්: `94712345678`.

### පියවර 4 — Bot එක start කරන්න

```bash
npm start
```

### පියවර 5 — Pair කරන්න (විදිය 2ක් තියෙනවා)

**විදිය A — Pairing site එකෙන් (ලේසිම):**

1. Browser එකේ `http://localhost:3000` open කරන්න.
2. ඔබේ WhatsApp number එක type කරන්න (country code එකත් එක්ක).
3. **Get Pairing Code** click කරන්න — ඉලක්කම් 8ක code එකක් එනවා.
4. Phone එකේ WhatsApp open කරලා: **Settings → Linked Devices → Link a device → Link with phone number instead** — code එක type කරන්න.

**විදිය B — QR code එකෙන්:**

Terminal එකේ පෙන්නන QR code එක WhatsApp **Linked Devices → Link a device** වලින් scan කරන්න.

Pair වුණාම terminal එකේ `✅ Malith-MD connected` කියලා පෙන්නනවා.

### පියවර 6 — Test කරන්න

WhatsApp එකේ bot number එකට `#menu` කියලා message එකක් යවන්න. Menu එක එනවා නම් bot එක වැඩ!

---

## 3. Free hosting එකට deploy කරන විදිය (Koyeb)

1. Code එක GitHub repo එකකට push කරන්න.
2. [koyeb.com](https://www.koyeb.com) එකේ free account එකක් හදන්න.
3. **Create Service → GitHub** — ඔබේ repo එක තෝරන්න.
4. Build command: `npm install` — Run command: `npm start`.
5. Environment variable එකක් දාන්න: `PORT` = `8000` (Koyeb auto දෙනවා නම් අවශ්‍ය නැහැ).
6. Deploy වුණාම Koyeb දෙන link එක තමයි pairing site එක — අනිත් අයට ඒ link එක දෙන්න.

**Render වලත් ඒ විදියටම පුළුවන්:** [render.com](https://render.com) → New Web Service → repo එක තෝරන්න → Build: `npm install`, Start: `npm start`. (Free plan එකේ 15 min inactive වුණොත් service එක sleep වෙනවා — ඒක සාමාන්‍යයි.)

> **Deploy වුණාට පස්සේ:** pairing site එකේ number එක දාලා pair කරපු කෙනාගේ number එකෙන් bot එක run වෙන්නේ නැහැ — pair කරන්නේ bot එක run වෙන number එක විතරයි. අනිත් අයට bot එක පාවිච්චි කරන්න පුළුවන් ඒ number එකට message කරලා / group වලට add කරලා.

---

## 4. Commands

Prefix එක `#`.

| Menu | Commands |
|---|---|
| **Main** | `#menu` `#ping` `#alive` `#getdp` `#settings` `#jid` `#loveyou` |
| **Group** | `#kick` `#add` `#promote` `#demote` `#mute` `#unmute` `#lock` `#unlock` `#setname` `#setdesc` `#link` `#revoke` `#tagall` `#hidetag` `#admins` `#groupinfo` `#requests` `#approve all` `#reject all` `#antilink` `#antilinkact` `#antispam` `#warn` `#resetwarn` `#warns` `#welcome` `#goodbye` `#gsettings` `#leave` `#antiedit` `#antidelete` |
| **Tools** | `#vv` `#tostatus` `#ai` |

Menu එකේ පෙනුම: image එකක් + COMMANDS PANEL එක (Runtime, Owner, Version, Memory, Platform) + "Reply with a number" + Select Category / Ping / Alive buttons. Menu එකෙන් පස්සේ 1, 2, 3 කියලා reply කරලා category එක බලන්න පුළුවන්.

**Antiedit / Antidelete:** group එකක කවුරුහරි message එකක් edit කළොත් / delete කළොත්, bot එක original message එක ආපහු group එකට දානවා. Default on. `#antiedit off` / `#antidelete off` කියලා off කරන්න පුළුවන් (group admin විතරයි).

**VV (view-once):** කවුරුහරි view-once photo/video එකක් දැම්මොත් bot එක ඒක සාමාන්‍ය message එකක් විදියට ආපහු දානවා. `#vv` කියලා view-once message එකට reply කරලත් ගන්න පුළුවන්.

**AI (`#ai <question>`):** Google Gemini (free tier) එකෙන් උත්තර දෙනවා — ඕනෑම කෙනෙක්ට use කරන්න පුළුවන්. Key එක host එකේ Secret env var `GEMINI_API_KEY` විදියට set කරන්න ඕනේ — Google AI Studio (aistudio.google.com) එකෙන් free key එකක් හදාගන්න. Key එක code එකේ / chat එකේ දාන්න එපා. Model එක වෙනස් කරන්න ඕනේ නම් `GEMINI_MODEL` env var එකෙන් පුළුවන් (default `gemini-3.8-flash`).

---

## 5. Settings

Settings save වෙන්නේ `settings.json` file එකේ — database එකක් අවශ්‍ය නැහැ. Group settings (welcome / antilink / antispam / antiedit / antidelete) හැම group එකකටම වෙන වෙනම save වෙනවා.

- `#gsettings` — group settings බලන්න
- `#antiedit on|off` — edit කරපු message වල original එක පෙන්නන එක on/off කරන්න
- `#antidelete on|off` — delete කරපු message ආපහු දාන එක on/off කරන්න

---

## 6. ප්‍රශ්න ආවොත්

| ප්‍රශ්නය | විසඳුම |
|---|---|
| QR / pairing code එන්නේ නැහැ | Bot එක restart කරන්න (`npm start`). Phone එකේ internet තියෙනවද බලන්න. |
| `Logged out` කියලා පෙන්නනවා | `session/` folder එක delete කරලා ආයෙ pair කරන්න. |
| Bot එක offline යනවා | Free host එක sleep වෙලා — Koyeb / Render dashboard එකෙන් service එක wake කරන්න. |
| Command එකක් වැඩ කරන්නේ නැහැ | Prefix එක `#` ද කියලා බලන්න. Group command නම් bot එක admin ද කියලා බලන්න. |
| View-once media එක ආපහු එන්නේ නැහැ | View-once message එක bot එකට ලැබුණාද බලන්න — bot එක group එකේ ඉන්න ඕන. |

---

## 7. Files

```
malith-md-bot/
├── index.js            — bot එක start වෙන්නේ මෙතනින්
├── config.js           — bot name, owner number, prefix, port
├── settings.json       — settings (database නැතුව)
├── package.json        — dependencies
├── lib/                — settings, menu UI, antiguard, helpers
├── commands/           — Main, Group, Tools
├── server/             — pairing website (Express)
├── public/             — pairing site page (index.html)
├── assets/menu.jpg     — #menu එකේ පෙන්නන image එක
└── session/            — login session (gitignore කරලා තියෙන්නේ — share කරන්න එපා!)
```

## 8. MongoDB (optional)

Bot එක වැඩ කරන්නේ `settings.json` එකෙන් — MongoDB නැතුවත් වැඩ කරනවා. MongoDB connect කළොත් settings online save වෙනවා, redeploy කරත් / host මාරු කරත් settings නැති වෙන්නේ නැහැ.

- Free Atlas cluster එක: `malith-md` (Singapore, M0 free tier)
- Connection string එක host එකේ `MONGODB_URI` environment variable එකට දාන්න — code එකේ / GitHub එකේ දාන්න එපා.
- `MONGODB_URI` නැත්නම් bot එක සාමාන්‍ය විදියට `settings.json` එකෙන් වැඩ කරනවා.
- **දෙවැනි deployment එකකට:** ඒ host එකේ `MONGODB_DB` environment variable එකට වෙන database name එකක් දාන්න (උදා: `malith-md-2`). එකම connection string එකෙන් වැඩ කරනවා — settings / pairing attempts සම්පූර්ණයෙන්ම වෙන් වෙනවා.

## 9. Multi-session — එක process එකේ bot 5ක්

එක deployment එකකින් main bot එක + guest bot 4ක් — මුළු **bot 5ක්** — run වෙනවා. Guest කෙනෙක් pairing site එකෙන් pair කරගත්තොත් එයාගේම Malith-MD bot එකක් හැදෙනවා, එයාගේ number එකෙන්, එයාගේ settings වලින්.

- `config.js` වල `maxBots: 5` — slot 5ම පිරුණොත් අලුත් number එකකට code එකක් ලැබෙන්නේ නැහැ ("All bot slots are full — 5 bots are already running").
- Main bot එකේ owner වෙන්නේ එයාගේ session එකේ pair වෙලා තියෙන number එක — `config.js` වල `ownerNumber` එක තියෙන්නේ pair වෙන්න කලින් fallback එකක් විදියට විතරයි. දෙවැනි deployment එකක main bot එක වෙන number එකකින් pair වුණත් owner හරියටම ඒ number එක වෙනවා.
- **දෙවැනි deployment එකකට (උදා: Infrlo):** `PAIR_SITE_URL` environment variable එකට ඒ site එකේ URL එක දාන්න (උදා: `https://malith-md.infrlo.com`). එතකොට `#menu`, `#ping` සහ anti-delete/edit panel වල link එක ඒ site එකට යනවා — bot-hosting link එකට නෙවෙයි. Default එක bot-hosting URL එක.

## 10. Pairing password (අනිවාර්යයි)

Pairing site එකෙන් code එකක් / QR එකක් ගන්න කලින් pairing password එකක් දෙන්න ඕනේ.

- Password එක host එකේ `PAIR_PASSWORD` environment variable එකට Secret එකක් විදියට දාන්න — code එකේ / GitHub එකේ / chat එකේ දාන්න එපා.
- `PAIR_PASSWORD` set කරලා නැත්නම් pairing සම්පූර්ණයෙන්ම වැඩ කරන්නේ නැහැ (code / QR දෙකම refuse වෙනවා) — එහෙම වුණොත් host එකේ env var එක check කරන්න.
- වැරදි password එකක් දුන්නොත් "Wrong password. Please try again." කියලා පෙන්නනවා — ඒකෙන් number එක block වෙන්නේ නැහැ.

**Made fresh for Malith Nirmal — කිසිම කෙනෙකුගේ private code එකක් copy කරලා නැහැ.**
