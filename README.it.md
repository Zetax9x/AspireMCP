# Aspire MCP

**Fa lavorare un assistente AI dentro Vectric Aspire: legge il lavoro aperto, disegna vettori, crea percorsi utensile e gestisce le tue frese.**

🇬🇧 [Read in English](README.md)

È un fork di [NicoMancinelli/AspireMCP](https://github.com/NicoMancinelli/AspireMCP), che ha avuto l'idea e ha scritto il server Python e il gadget originali. Questo fork fa funzionare il collegamento su **Aspire 12.5**, aggiunge un **server che richiede solo Node.js** e riporta che cosa è stato provato davvero.

> Non ufficiale e non affiliato a Vectric. Serve la tua copia di Aspire con licenza. Qui non c'è software Vectric.

## Che cosa aggiunge

- **Aspire 12.5:** il gadget è corretto e usato per preparare un lavoro completo.
- **Niente Python:** basta Node.js, senza pacchetti da installare. La versione Python originale resta inclusa.
- **Disegno pronto:** rettangoli anche con angoli tondi, cerchi, ovali, forme libere e scritte con qualsiasi carattere di Windows.
- **Percorsi pronti:** svuotamento, V-Carving e profilo con le tue frese, anche con ingresso in rampa, senza scrivere codice.
- **Controllo del file macchina:** dopo il salvataggio cerca rapidi nel materiale, discese dritte e passate troppo profonde. Legge il G-code e i file Helios `.hel`.
- **Utensili:** oltre a leggerli, può cambiare avanzamenti, giri e passate, rinominarli e dividerli in gruppi.
- **Più sicurezza:** prima mostra un'anteprima, tiene una copia di riserva con la data e non scrive se Aspire è aperto.
- **Aspire non resta bloccato:** se un comando non risponde, il collegamento si chiude. Si chiude da solo anche dopo 15 minuti di inattività.

## Installazione

Servono Windows, Aspire 12.5, [Node.js](https://nodejs.org) 22.13 o successivo e un programma come Claude Code o Claude Desktop.

**1. Scarica i file**

```powershell
git clone https://github.com/Zetax9x/AspireMCP C:\AspireMCP
```

**2. Copia il gadget nella cartella Gadgets di Aspire**, poi riavvia Aspire

```powershell
Copy-Item C:\AspireMCP\aspire_mcp\gadgets\mcp_bridge.lua "C:\Users\Public\Documents\Vectric Files\Gadgets\Aspire V12.5\"
```

**3. Collega il server a Claude Code**

```powershell
claude mcp add aspire -s user -- node C:\AspireMCP\node\server.js
```

Per Claude Desktop e altri programmi vedi il [readme inglese](README.md#install).

## Primo uso

1. Apri in Aspire un **lavoro di prova vuoto**, non uno vero.
2. Scrivi all'assistente: *"Collegati ad Aspire e dimmi che lavoro è aperto."*
3. Quando è in attesa, clicca **Gadget > mcp_bridge** in Aspire.
4. Quando ha finito, libera Aspire da solo.

**Un clic per ogni lavoro:** l'assistente ha l'istruzione di fare tutto con lo stesso collegamento e di liberare Aspire da solo quando ha finito. Se se ne dimentica, il collegamento si chiude dopo 15 minuti di inattività. Puoi anche chiedergli di liberare Aspire o chiudere la sua sessione. Salva il lavoro prima di iniziare.

Durante il collegamento la finestra di Aspire resta bloccata: è normale. Se il gadget dice che non riesce a collegarsi, fai prima partire il collegamento dall'assistente e poi clicca di nuovo.

Un esempio di richiesta: *"Svuota il livello Fondo a 4 mm con la mia fresa da 11. Non taglia al centro, quindi entra con una rampa da 60 mm. Salva il file per la mia macchina e controllalo."*

Per disegnare: *"Sul livello Scritte scrivi Maria Rossi in Edwardian Script, alto 24 mm, centrato a 200, 95."* Le misure partono dall'angolo in basso a sinistra del materiale.

I percorsi pronti funzionano con frese sferiche, cilindriche, con raggio, punte a V, da incisione e sferiche coniche. Restano fuori punte per forare, frese sagomate e utensili speciali.

## Sicurezza

- **Controlla sempre i percorsi prima di tagliare**, nell'anteprima 3D e nel file per la macchina. L'AI può sbagliare profondità, avanzamenti e ingressi nel materiale.
- Il controllo del file segue solo il centro della fresa: non conosce i morsetti, la macchina o la forma dell'utensile. Un risultato pulito non sostituisce la tua verifica.
- Salva il lavoro prima di collegarti: l'assistente può modificare il lavoro aperto.
- Il collegamento funziona solo dentro il tuo PC, ma non ha una password: finché è aperto, un altro programma del PC potrebbe usarlo.
- Per annullare una modifica agli utensili, chiudi Aspire e rimetti la copia di riserva al posto di `tools.vtdb`.

## Che cosa è stato provato

Su Windows 11 con Aspire 12.5.0.4 e Node.js 26: collegamento, lettura del lavoro, importazione DXF, disegno di forme e scritte, percorsi di profilo, svuotamento e V-Carving con rampa in un lavoro in millimetri, salvataggio in G-code e in formato Helios, controllo dei file, modifica e gruppi degli utensili.

Non sono stati provati i lavori in pollici o con l'origine in un altro punto, il server Python con il gadget corretto, le altre versioni di Aspire e VCarve.

L'elenco completo dei comandi, le impostazioni e le note tecniche sono nel [readme inglese](README.md).

## Crediti e licenza

Progetto originale di [Nico Mancinelli](https://github.com/NicoMancinelli/AspireMCP). Supporto ad Aspire 12.5, server Node e test di [Zetax9x](https://github.com/Zetax9x), sviluppati con l'aiuto di Claude.

Il progetto originale non indica una licenza, quindi questo fork non può concederne una per il codice originale. Chiedi all'autore prima di riutilizzarlo o ridistribuirlo.
