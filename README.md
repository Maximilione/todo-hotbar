# todo-hotbar

Mod per [Claude Code](https://claude.com/claude-code): un pannello laterale con i TODO del progetto e il work state di [claude-mem](https://github.com/thedotmack/claude-mem). Per ogni voce prepara un prompt pronto da inserire, lanciare o far ottimizzare.

```
[ Selected 3 ] [ Tutti 7 ] [ ⟳ Ricarica ]
progetto: acmeapp, acme · 2 file · 1 claude-mem
▶ Build iOS
  acme
  [ Inserisci ] [ Esegui ] [ ✨ ] [ ⧉ Nuova sessione ] [ 📌 ]
◇ fix login
  TODO.md:2
  [ Inserisci ] [ Esegui ] [ ✨ ] [ ⧉ Nuova sessione ] [ ✓ ]
```

## Requisiti

- Claude Code con supporto alle mod (hooks module).
- Opzionale: il plugin [claude-mem](https://github.com/thedotmack/claude-mem) per le voci del work state. Senza, il pannello mostra solo i file.
- macOS per il pulsante **⧉ Nuova sessione** (usa Terminal.app).

## Installazione

Al prompt di una sessione Claude Code:

```
/plugin install todo-hotbar --marketplace Maximilione/todo-hotbar
```

Rispondi `y` per aggiungere il marketplace, poi scegli lo scope (`user` = in ogni sessione).

Da shell:

```sh
claude plugin install todo-hotbar --marketplace Maximilione/todo-hotbar
```

App desktop: **+** accanto al prompt → **Plugins** → **Add marketplace** con `Maximilione/todo-hotbar` → **Add plugin**.

Le sessioni già aperte caricano la mod solo al prossimo avvio.

## Fonti

### File del progetto

Vengono letti i file con nome `TODO`, `TODOS`, `TASKS`, `BACKLOG` o `ROADMAP` (maiuscole o minuscole, estensione `.md`, `.markdown`, `.txt` o nessuna). La mod li cerca nella root del progetto, in `docs/` e in `.claude/`.

- Se il file contiene checkbox, contano solo le righe `- [ ] ...` (anche `*`, `+`, `1.`).
- Senza checkbox, conta ogni voce di elenco puntato.
- Le sezioni con titolo `Done`, `Fatto`, `Completato`, `Chiuso` o `Closed` e i blocchi di codice vengono saltati.
- I file sopra i 2 MB vengono ignorati.

```markdown
# Sprint
- [ ] fix login
- [x] già fatto        ← ignorata

## Done
- [ ] vecchia voce     ← ignorata
```

### claude-mem

Sono le voci `[todo]` e `[doing]` restituite da `work_state_read` per il progetto della sessione. Se claude-mem non risponde, il pannello tiene le ultime voci lette e mostra un avviso.

## Aggiornamento

| Quando | Cosa rilegge |
| --- | --- |
| ogni 4 s | file (solo se cambiati) |
| ogni 30 s | claude-mem |
| fine turno, sessione inattiva | tutto |
| ritorno sul tab o sulla finestra del terminale | tutto |
| **⟳ Ricarica** o `/todo` | tutto |

Se il motore ricarica la mod a metà sessione, il polling riparte da solo alla prima di queste occasioni.

## Pannello

- **Selected**: le voci del progetto aperto, cioè tutti i file più le voci claude-mem che citano il nome della cartella (nella lista, nel testo o nei dettagli). In cima le voci fissate con 📌.
- **Tutti**: ogni voce, anche di altri progetti.
- Ordine: prima le voci in corso (▶), poi i file (◇), poi claude-mem (●), in fondo `owner-goals`.
- Il pannello mostra 10 voci; **Mostra tutti** le espande.
- La status line mostra il conteggio (`☐ 5 todo`).
- Si apre da solo nei terminali larghi almeno 144 colonne. Altrimenti si apre con `/todo`.

### Pulsanti per voce

| Pulsante | Azione |
| --- | --- |
| **Inserisci** | mette il prompt nella casella, senza inviarlo |
| **Esegui** | invia il prompt nella sessione corrente |
| **✨** | riscrive il prompt con Haiku usando il contesto (le righe intorno nel file o i dettagli claude-mem); consuma token solo al click |
| **⧉ Nuova sessione** | apre una nuova finestra di Terminal.app nel progetto con `claude` e il prompt (solo macOS) |
| **📌** | fissa una voce claude-mem in Selected; salvato per progetto |
| **✓** | spunta la voce nel file (`[ ]` → `[x]`); se la riga è cambiata non tocca nulla e ricarica |

Il prompt di base chiede di leggere il contesto, pianificare, correggere la causa alla radice, verificare davvero e poi spuntare la voce (`[x]` nel file, oppure `work_state_write` per claude-mem).

## Sviluppo

```sh
claude plugin validate .   # manifest e hooks module
claude plugin test .       # test in hooks/register.test.tsx
claude --plugin-dir .      # sessione con la mod caricata dalla cartella
```

Struttura:

```
.claude-plugin/plugin.json       manifest
.claude-plugin/marketplace.json  marketplace (installazione da GitHub)
hooks/hooks.json                 elenco dei moduli
hooks/register.tsx               pannello, polling, comandi
hooks/parse.ts                   parsing di file e work state (funzioni pure)
hooks/register.test.tsx          test
types/index.d.ts                 tipi e contratto di $.state
```

## Licenza

[MIT](LICENSE)
