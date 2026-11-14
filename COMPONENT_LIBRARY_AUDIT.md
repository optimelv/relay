# Component-library audit — Agent Skills Hub

**Historischer Entwurf:** Der Abschnitt vom 10. Oktober beschreibt frühere Shelf-/Matrix-Überlegungen, nicht den aktuellen Relay-App-Scope. Für die heute verfügbaren Quellen und die Projektkonfiguration gilt der Nachtrag **11. Oktober 2026** weiter unten.

Stand: 10. Oktober 2026. Ziel ist ein quelloffener Desktop-Hub für installierte Skills, Plugins und projektbezogene Agent-Konfigurationen. Das ist **kein** UI-Kit und keine Marketplace-Website. Deshalb zählt hier ein Muster nur, wenn es einen konkreten Verwaltungsablauf klarer macht.

## Klare Auswahl für den ersten Produktentwurf

| Rang | Quelle | Was konkret übernehmen | Warum sie passt | Lizenz-/Reuse-Entscheid |
|---|---|---|---|---|
| 1 | [shadcn/ui](https://ui.shadcn.com/docs/components) | zugängliche Primitive, Command-Menü, Sheet/Dialog, Tabelle, Checkbox, Tooltip | solide Interaktion und ein sauberer Ausgangspunkt; das Produkt erhält seine eigene Gestalt darüber | MIT; als technisches Fundament geeignet |
| 2 | [Cult UI](https://www.cult-ui.com/docs) | Prompt Composer als Referenz für die „Agent, richte das ein“-Oberfläche; Halo nur sehr zurückhaltend | hat genau den agentischen Kontext, echte Dokumentation, Registry und nachvollziehbare Zustände | MIT laut Docs; einzelne Komponenten und Abhängigkeiten vor Übernahme prüfen |
| 3 | [beUI](https://beui.dev/) / [Repository](https://github.com/starc007/ui-components) | Agent-UI: Approvals, Tool Results, Chat/Prompt-Controls; Motion mit Reduced-Motion- und A11y-Tests | einzige geprüfte freie Quelle mit direktem Agent-UI-Fokus und klarer Registry | MIT; einzelne Abhängigkeiten und Komponenten trotzdem selektiv prüfen |
| 4 | [BoardUI](https://www.boardui.com/) | dichte Datenansichten, Tastatur-Suche, Tabellen- und Chart-Hierarchie | beste Referenz für Updates, Quellen, Konflikte und Projekt/Agent-Vergleich | nur die explizit als MIT markierten Free-Komponenten; Pro-Code ist ausgeschlossen |
| 5 | [Kobra](https://kobra.systems/components/input-otp?via=houdayfa) | dreigeteilter Arbeitsbereich: Navigation, Vorschau, präzise technische Details | die Informationshierarchie ist für Skill-Inspektion stärker als die konkrete OTP-Komponente | Lizenz vor Code-Reuse nicht verifiziert; nur Gestaltungsmuster |

**Nicht als Basis verwenden:** Rare UI (attribution- und Commons-Clause-Bedingungen), Cult UI Pro und BoardUI Pro. Sie sind brauchbare Inspiration, aber für einen öffentlichen OSS-Hub rechtlich oder strategisch falsch. Eine reine „coole Komponenten-Sammlung“ würde zudem die eigentliche Differenzierung des Hubs nicht lösen.

## Visuell überprüfte Referenzen

Ich habe die folgenden acht Seiten im Browser angesehen, nicht nur Suchtreffer gelesen.

| Seite | Sichtbarer Befund | Übertragung auf den Hub |
|---|---|---|
| [shadcn/ui](https://ui.shadcn.com/) | ruhige Demonstrationsfläche mit echten Controls und gut lesbaren Zuständen | pragmatische Basiskomponenten; keine shadcn-Standardoptik als Endzustand |
| [Cult UI](https://www.cult-ui.com/) | dunkle, materielle Bühne; große, einzelne Botschaft; die Beispiele wirken wie Produktoberflächen | ein klarer visueller Auftakt für „Bibliothek“, danach sehr knappe Copy |
| [BoardUI](https://www.boardui.com/) | große Typografie, breiter Weißraum, dichter Header mit Suche und Tastaturhinweis | globale Suche bleibt permanent; Update-/Quellenansichten dürfen datendicht sein |
| [useLayouts Confidential Folder](https://uselayouts.com/docs/components/confidential-folder) | ein einzelnes, physisches Ordnerobjekt im Zentrum, wenig Text | nur als gezielter Detail-Moment für eine Sammlung, niemals als wiederholte Card-Kachel |
| [Kobra Input OTP](https://kobra.systems/components/input-otp?via=houdayfa) | dunkle, editorartige Dreiteilung und Code/Props direkt am Objekt | Skill-Detail: links Bestand, Mitte Wirkung/Vorschau, rechts Provenance und Scope |
| [21st.dev](https://21st.dev/) | sehr reduzierte Landing-Inszenierung; klare Navigation zu Components/Templates/Themes | als Katalog-/Entdeckungsprinzip brauchbar, aber nicht als Produktoberfläche kopieren |
| [Affect UI](https://www.affectui.com/?v=2) | dunkle Bühne mit viel kontrollierter Tiefe und produktnahen Screens | Material und Fokus übernehmen, keine unscharfen Hintergrund-Collagen |
| [ui.watermelon.sh](https://ui.watermelon.sh/) | beim Abruf nur leere weiße Fläche | keine brauchbare Designentscheidung daraus ableiten |

## Vollständiges Inventar

„Geprüft“ heißt: Landingpage plus Docs/Katalog oder konkrete Komponente, soweit ohne Konto erreichbar. Wo das nicht möglich war, steht es explizit dabei. Es ist **keine** Zusage, dass jedes Element im Endprodukt installiert oder einzeln getestet wird.

| Quelle | Prüfabschnitt | Relevantes Muster für den Hub | Lizenz / Reuse | Urteil |
|---|---|---|---|---|
| [shadcn/ui](https://ui.shadcn.com/docs/components) | Landing, Komponenten-Katalog | Dialog, Sheet, Command, Tooltip, Data Table als robuste Basis | MIT; Registry-Code ist kopierbar | **Technische Basis** |
| [pdfcn](https://github.com/shadcn-labs/pdfcn) | README, Komponenten-/Block-Konzept | zukünftiger Export „Skill-Audit als PDF“ | MIT; aber PDF-Export ist nicht MVP | Später, nicht UI-Basis |
| [Shadcn Labs](https://www.shadcn-labs.com/) | Katalog/Registry geprüft | Entdecken installierbarer Registry-Items | einzelne Projekte und Lizenzen separat prüfen | Quelle für Discovery, kein gemeinsamer Codepool |
| [ObsidianUI Draggable Marquee](https://www.obsidianui.dev/docs/draggable-marquee) | konkrete Komponente geprüft | horizontale Herkunfts-/Update-Zeitlinie denkbar | Lizenz vor Reuse offen | nur wenn eine echte Zeitachse gebraucht wird |
| [Pixel Perfect](https://www.pixel-perfect.space/) / [GitHub](https://github.com/vansh-nagar/Pixel-Perfect) | Landing und zugehöriges GitHub-Profil geprüft | einzelne kontrollierte Hover-/SVG-Details | Repository ist öffentlich; Lizenz der konkreten Datei vor Copy prüfen | starke Bewegungsideen, keine Basis |
| [Xevrion UI Lab](https://lab.xevrion.dev/) | Landing/Katalog erreichbar, aber ohne belastbare OSS-Lizenzsignale | hochwertige kleine Interaktionsreferenzen | offen | Inspiration, kein Code |
| [Rare UI](https://www.rareui.com/) / [Repository](https://github.com/swamimalode07/rare-ui) | Katalog und Registry geprüft, u. a. Folder Component | einzelne, ausdrucksstarke Detailbewegungen | MIT **mit Commons Clause und Pflicht-Attribution** | Nicht in OSS-Hub übernehmen |
| [Arise UI](https://ariseui.vercel.app/) | Landing/Katalog geprüft | komprimierte App-Module | Lizenz nicht verifiziert | Inspiration; erst Repo/Lizenz prüfen |
| [Spectrum UI](https://ui.spectrumhq.in/) | Landing/Katalog geprüft | stabile, zurückhaltende Controls | Lizenz nicht verifiziert | Alternative zu shadcn nur nach Lizenzprüfung |
| [EvilCharts](https://evilcharts.com/) | Landing/Katalog geprüft | Update-Aktivität, Quelle/Alter, Konfliktanzahl als kleine Datenvisualisierung | Lizenz nicht verifiziert | gezielt für Updates, nicht dekorativ |
| [Originkit](https://originkit.dev/) | Landing/Dokumentation geprüft | Workflow-/App-Blöcke | Lizenz offen | Referenz für produktnahe Flows |
| [Atelier UI](https://atelier-ui.com/) / [GitHub-Profil](https://github.com/whatisjery) | Landing und Profil geprüft; kein eindeutiger Paket-Lizenzanker | Typografie und sparsame Editorial-Rhythmik | offen | nur visuelle Referenz |
| [Sora Labs UI](https://ui.soralabs.studio/catalog) | Katalog geprüft | Agent- und Workspace-Module | Lizenz offen | einzelne Muster nach Audit |
| [Cue Design](https://cuedesign.space/) | Landing/Katalog geprüft | Informationsdichte, nicht das Branding | Lizenz offen | Inspiration |
| [beUI](https://beui.dev/) / [Repository](https://github.com/starc007/ui-components) | Landing, README, Registry- und Agent-Integration geprüft | Prompt, Approval, Tool Result, File Upload und Charts; Motion mit reduzierter Bewegung | MIT laut Repository | **beste selektive Ergänzung** |
| [PanelUI](https://panelui.dev/) | Landing/Katalog geprüft | Settings-/Dashboard-Dichte | Lizenz offen | Inspiration für Preferences |
| [useLayouts](https://uselayouts.com/) | Landing und [Confidential Folder](https://uselayouts.com/docs/components/confidential-folder), [Accessible Action](https://uselayouts.com/docs/components/accessible-action) | eine starke Objekt-Metapher für Sammlungen; zugängliche Aktionsauslösung | Registry-/Lizenzstatus vor Copy offen | **hochwertige visuelle Referenz** |
| [Libraries.dev](https://libraries.dev/) | Landing/Verzeichnis geprüft | Installationsquelle und Projekt-Ökosystem sichtbar machen | keine Komponentensammlung | Discovery-/Provenance-Referenz, kein UI-Code |
| [Affect UI](https://www.affectui.com/?v=2) | Landing plus Library-Hinweise geprüft | AI-nahe Bausteine, ruhige dunkle Materialität | Free/Pro-Mischung; konkrete Lizenz vor Copy prüfen | starke Inspiration, selektiver Code nur mit Lizenz |
| [Kobra](https://kobra.systems/components/input-otp?via=houdayfa) | konkrete Input-OTP-Ansicht inkl. Props/Code geprüft | ausgewähltes Objekt immer zusammen mit Verhalten und Details zeigen | Free/Pro-Mischung; konkrete Lizenz offen | **Informationsarchitektur übernehmen** |
| [ui.watermelon.sh](https://ui.watermelon.sh) | visuell geladen, in der Prüfung leer | keine | offen | keine Entscheidung daraus |
| [21st.dev](https://21st.dev/) | Landing, Components/Templates/Themes und Agent-Schnittstellen sichtbar | Catalog/Search und agent-lesbare Discovery | Angebot hat freie und bezahlte Teile; individuelle Lizenz prüfen | Referenz für Discovery, nicht Framework-Abhängigkeit |
| [Cult UI](https://www.cult-ui.com/docs) | Landing, Docs, Installation, LLM/Agent-Dokumentation, Onboarding geprüft | Prompt Composer, Onboarding, App/Workspace-Controls; machine-readable Docs sind für den Hub besonders lehrreich | Docs bezeichnen die freie Registry als MIT; **Pro** hat restriktive Terms | **gezielte Free-Komponenten möglich** |
| [BoardUI](https://www.boardui.com/) | Landing, Lizenz, Katalog-/Agent-Anbindung geprüft | Datentabellen, Charts, Quick Search, Token-System | Free-Quelle laut Lizenz MIT; Pro-Code kann nicht in konkurrierende UI-Kits/OSS-Komponentensammlungen | **Muster + Free nach Einzelcheck** |

## Shadcn Labs, vertieft: konkrete Kandidaten statt nur „Katalog“

[Shadcn Labs](https://www.shadcn-labs.com/) ist kein einheitliches Package. Es verlinkt eigenständige Projekte; Lizenz, Wartung und Abhängigkeiten gelten jeweils pro Repository. Die Seite führt unter anderem `mcpcn`, `termcn`, `editorcn`, `pdfcn`, `startercn`, `skills` und `agentcn`. Für den Hub sind nur vier davon konkret relevant.

| Projekt / Item | Produktaufgabe im Hub | Was tatsächlich verfügbar ist | Dependencies / Lizenz | Entscheidung |
|---|---|---|---|---|
| [mcpcn](https://github.com/shadcn-labs/mcpcn) → [`table`](https://raw.githubusercontent.com/shadcn-labs/mcpcn/main/registry.json) | Library-Inspector und Update-Queue | auswählbare Daten-Tabelle für Chat/MCP-Interfaces | `@base-ui/react`, `lucide-react`, shadcn `button`/`popover`/`select`/`input`, MIT | **Kandidat**, aber nur nach Quell-Diff: die Table ist in eine Apps-SDK-Theme-Registry eingebettet |
| mcpcn → `option-list` | Scope-Selector: welche Agenten/Projekte sollen ein Skill erhalten? | Ein- oder Mehrfachauswahl, passend für eine deklarative Apply-Plan-Ansicht | `@base-ui/react`, `lucide-react`, `button`, Apps-SDK-Theme, MIT | **Kandidat**, aber wir übernehmen die semantische Auswahl, nicht die Tag-Optik |
| mcpcn → `progress-steps` + `status-badge` | Install-/Update-Plan mit überprüfbaren Schritten und Ergebnis | Status- und Schritt-Block; sinnvoll für einen geöffneten Apply-Plan | nur `lucide-react` plus Apps-SDK-Theme, MIT | **Kandidat**, wenn die bestehende App ein solches Review benötigt; ansonsten keine vorzeitige Komponente |
| mcpcn → `chat-conversation`, `message-bubble`, `quick-reply` | zukünftiger „Agent schlägt Sortierung vor“-Dialog | vollständige Chat-Surface, Quick Replies | `@base-ui/react`, `lucide-react`, Dropdown + eigene Theme/Types, MIT | **Nicht MVP**. Keine Chat-Fläche bauen, nur weil sie vorhanden ist; ein Composer mit Diff ist besser |
| mcpcn → Payment, Social, Map, Event, Blog, Hero | keine der Kernaufgaben | Registry enthält überwiegend domänenfremde Komponenten | teils Leaflet / React-Leaflet und zusätzliche Shared Types, MIT | **Ausgeschlossen**: unnötige Abhängigkeiten und keine Produktaufgabe |
| [editorcn](https://github.com/shadcn-labs/editorcn) → `editor`/`block-editor` | Skill-/Projekt-Notizen oder lange Prompt-Dokumente | zwei große Rich-Text-Pakete | 42 Dateien/21 bzw. 38 Dateien/29 Dependencies; Tiptap Peer Dependencies; Registry-Code | **Ausgeschlossen aus MVP**. Notizen brauchen zunächst Markdown/Textarea, kein Editor-Subsystem |
| [pdfcn](https://github.com/shadcn-labs/pdfcn) | exportierbarer Audit-Bericht | PDF React-Komponenten für Takumi/Forme | MIT; eigene Renderer | **Später**. Erst wenn Nutzende einen exportierten Review brauchen |
| [skills](https://github.com/shadcn-labs/skills) | kein UI-Code, aber Referenz für Skill-Provenance | MIT-Skills wie `launch-shadcn-registry`; Projekt enthält Claude-/Agents-Skill-Ordner | MIT | **Produkt-Referenz**, nicht Runtime-Abhängigkeit: zeigt mehrere Agent-Pfade, löst aber keine Installation/Inventarisierung |
| [termcn](https://termcn.com/docs) | mögliche terminalartige Statusansicht | terminal-inspirierte React/shadcn-Komponenten | MIT, laut Upstream; Catppuccin Mocha, JetBrains Mono, scharfe Kanten | **Ausgeschlossen als System**. Ein terminaliger Log-Detailzustand kann original gestaltet werden, die Gesamtoptik wäre zu cosplay-artig |
| `startercn`, `framecn`, `ogimagecn`, `emailcn`, `shadercn`, `mdxcn`, `agentcn`, `shadcn-cssinjs` | keine direkte Verwaltungsaufgabe | Boilerplate, Medien-, E-Mail-, Shader-, MDX-, Agent-Rezepte und CSS-in-JS-Port | je Projekt separat; hier nicht als Reuse verifiziert | **Ausgeschlossen**: keine Lizenz-/Dependency-Übernahme ohne konkrete Produktaufgabe |

### Konsequenz für die technische Entscheidung

Die Shadcn-Labs-Sammlung liefert **Bausteine**, keine Architektur für einen lokalen Multi-Agent-Manager. Der wirtschaftlich saubere Weg ist daher: vorhandene, zugängliche Primitive (shadcn/Base UI) verwenden; maximal `table`, Auswahl und Step-Status als punktuelle Kandidaten in einem späteren Source-Diff prüfen. Keine vollständige Registry, kein Apps-SDK-Theme und keine automatische MCP-Installation übernehmen.

Besonders nützlich ist die Registry-Struktur als eigener Produkt-Lernpunkt: Ein Registry-Item kann Dateien, NPM-Dependencies, andere Registry-Items, CSS und Theme-Variablen enthalten. Der Hub muss diese vor der Installation als **Review-Plan** zeigen, statt „Install“ als undurchsichtigen Einzelklick zu behandeln. Die [offizielle Registry-Spezifikation](https://github.com/shadcn-ui/ui/blob/main/skills/shadcn/registry.md) verlangt für GitHub-Registries zudem einen zu Commit-SHA aufgelösten Snapshot; das ist die richtige Grundlage für Herkunft und Updates.

## Was daraus für die neue UI folgt

1. **Keine Textwand.** Pakete in der Bibliothek zeigen Name, Herkunft, Anzahl, Agents und gegebenenfalls ein Update. Beschreibungen und genaue Scopes gehören in den geöffneten Detailbereich.
2. **Drei feste Ebenen.** Library (Bestand) → Detail (Inhalt, Herkunft, Konflikt) → Apply-Plan (welche Agenten/Projekte ändern sich). Kein gleichzeitiges Dreispalten von allen Informationen.
3. **Pakete als Arbeitsobjekte.** Die aktuelle Shelf-Richtung verwendet ein ruhiges Ordnerobjekt pro Paket. Sammlungen bleiben eine Ebene zusätzlicher Metadaten; sie verschieben keine Agent-Dateien. Die Matrix bietet die dichtere Vergleichsansicht.
4. **Ein Agent-Composer statt Chat-Theater.** „Für dieses Projekt einrichten“ öffnet eine präzise Aufgabe mit Vorschlag, Diff und Bestätigung. Der Agent schreibt keine langen Selbstbeschreibungen in die UI.
5. **Bewegung erklärt Änderungen.** Ein Element kann beim Aktivieren sichtbar in Projekt und Agent wandern. Daueranimationen, glühende Pills und schwebende Effekte werden gestrichen.

## Reuse-Regeln für den späteren Code

- Zuerst eigene Tokens + shadcn-Primitiven. Das macht die Anwendung testbar, zugänglich und erspart einen zweiten visuellen Baukasten.
- Aus Cult UI nur konkrete freie Komponenten samt Abhängigkeiten, Version und Lizenztext importieren; keine pauschale Registry-Abhängigkeit.
- BoardUI-Pro, Cult-UI-Pro und Rare UI nicht kopieren. Bei BoardUI ist der Free/Pro-Schnitt explizit; bei Rare UI verhindern die Zusatzbedingungen die gewünschte offene Weiterverwendung.
- Dritte Quellen ohne eindeutige Lizenz werden in einer `THIRD_PARTY_NOTICES`-Liste erst nach einem konkreten Component-Entscheid dokumentiert. Inspiration ist kein Code-Reuse.

## Quellen und Unsicherheit

Primärquellen: [shadcn/ui Docs](https://ui.shadcn.com/docs/components), [pdfcn README](https://github.com/shadcn-labs/pdfcn/blob/main/README.md), [Rare UI LICENSE/README](https://github.com/swamimalode07/rare-ui), [Cult UI Docs](https://www.cult-ui.com/docs), [Cult UI Installation](https://www.cult-ui.com/docs/installation), [Cult UI Agent Docs](https://www.cult-ui.com/docs/llms), [beUI README](https://github.com/starc007/ui-components), [BoardUI License](https://www.boardui.com/license), [BoardUI Landing](https://www.boardui.com/). Preise, Komponentenzahlen, Zugangsvoraussetzungen und Lizenzbedingungen können sich ändern; vor jeder Code-Übernahme muss die konkrete Datei und ihr aktueller Lizenztext geprüft werden.


## Aktualisierte Quellenkonfiguration — 11. Oktober 2026

Dieser Nachtrag ersetzt die früheren **offenen Lizenz- und Registry-Statusangaben**. Der erste Audit priorisierte Komponenten für einen Produktentwurf. Die neue Prüfung macht freie Quellen auch für spätere konkrete Aufgaben auswählbar, ohne deren Komponenten jetzt zu installieren.

**Ergebnis:** Alle 26 gelieferten Bibliotheks-/Kataloglinks sind in `ui-sources.json` erfasst; `mcpcn`, `termcn` und `editorcn` ergänzen die separat geprüften Labs-Projekte. 17 öffentliche Drittanbieter-Registries sind in `components.json` konfiguriert; mit dem eingebauten `@shadcn` sind **18 Registries nativ durchsuchbar**. Hinzu kommen BoardUI als freie Item-Quelle mit derzeit defektem Index, zwei freie Paketquellen und acht Referenz-/Discovery-Quellen. Sechs dieser acht haben restriktive, gemischte oder individuelle Lizenzbedingungen. Sechs optionale Design-Werkzeuglinks stehen separat als nicht vertieft geprüfte Referenzen im Katalog.

Die registrierte Auswahl ist Entwicklungskonfiguration: Codex und Claude Code lesen dieselben Projektdateien und können mit shadcn CLI/MCP echte Items suchen und ansehen. Sie ist kein neuer Runtime-Code und kein Komponenten-Marktplatz innerhalb von Relay. Einzelne Komponenten werden erst für einen tatsächlichen Flow mit vollständigem Datei-, Dependency-, Lizenz- und Zielpfad-Review übernommen.

### Live geprüftes vollständiges Inventar

| Quelle | Primäre Lizenzquelle | Aktueller Zugriff | Native Suche |
|---|---|---|---|
| [shadcn/ui](https://ui.shadcn.com/) | [MIT](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md) | Native Registry-Suche | `@shadcn (eingebaut)` |
| [pdfcn](https://www.pdfcn.dev/) | [MIT](https://github.com/shadcn-labs/pdfcn/blob/main/LICENSE) | Native Registry-Suche | `@pdfcn` |
| [Shadcn Labs](https://www.shadcn-labs.com/) | [not_applicable](https://www.shadcn-labs.com/) | Discovery, Projektlizenz einzeln | `—` |
| [ObsidianUI](https://www.obsidianui.dev/) | [MIT](https://github.com/Atharvsinh-codez/ObsidianUI/blob/main/LICENSE) | Native Registry-Suche | `@obsidianui` |
| [Pixel Perfect](https://www.pixel-perfect.space/) | [MIT](https://github.com/vansh-nagar/Pixel-Perfect/blob/main/LICENSE) | Native Registry-Suche | `@pixel-perfect` |
| [Xevrion UI Lab](https://lab.xevrion.dev/) | [MIT](https://github.com/xevrion/ui-lab/blob/main/LICENSE) | Native Registry-Suche | `@xevrion` |
| [Rare UI](https://www.rareui.com/) | [MIT + Commons Clause + Attribution](https://github.com/swamimalode07/rare-ui/blob/main/LICENSE) | Restriktiv / Referenz | `—` |
| [Arise UI](https://ariseui.vercel.app/) | [MIT](https://github.com/Amitgajare2/ariseui/blob/main/LICENSE) | Native Registry-Suche | `@ariseui` |
| [Spectrum UI](https://ui.spectrumhq.in/) | [Apache-2.0](https://github.com/arihantcodes/spectrum-ui/blob/main/LICENSE) | Native Registry-Suche | `@spectrumui` |
| [EvilCharts](https://evilcharts.com/) | [MIT](https://github.com/legions-developer/evilcharts/blob/main/LICENSE) | Native Registry-Suche | `@evilcharts` |
| [Originkit](https://www.originkit.dev/) | [restricted_or_mixed](https://www.originkit.dev/docs/licensing) | Restriktiv / Referenz | `—` |
| [Atelier UI](https://www.atelier-ui.com/) | [MIT](https://github.com/whatisjery/atelier-ui/blob/main/LICENSE.md) | Native Registry-Suche | `@atelier` |
| [Sora UI](https://ui.soralabs.studio/catalog) | [Original MIT; Animate-UI-Anteile Commons Clause](https://github.com/SoraLabsOSS/ui/blob/main/LICENSE.md) | Gemischte Lizenz / Referenz | `—` |
| [Cue](https://www.cuedesign.space/) | [restricted_or_mixed](https://www.cuedesign.space/llms.txt) | Restriktiv / Referenz | `—` |
| [beUI](https://beui.dev/) | [MIT](https://github.com/starc007/ui-components/blob/main/LICENSE) | Native Registry-Suche | `@beui` |
| [PanelUI](https://panelui.dev/) | [MIT](https://github.com/panel-ui/PanelUI/blob/main/LICENSE) | Freie Paketquelle, keine Web-Registry | `—` |
| [useLayouts](https://uselayouts.com/) | [MIT](https://github.com/iurvish/uselayouts/blob/main/LICENSE) | Native Registry-Suche | `@uselayouts` |
| [Libraries.dev](https://libraries.dev/) | [MIT](https://github.com/Jakubantalik/Libraries.dev/blob/main/LICENSE) | Freie Paketquelle, keine Web-Registry | `—` |
| [Affect UI](https://www.affectui.com/?v=2) | [MIT](https://github.com/flohoeller/affectui/blob/main/LICENSE) | Native Registry-Suche | `@affectui` |
| [Kobra](https://kobra.systems/components/input-otp) | [restricted_or_mixed](https://kobra.systems/terms) | Restriktiv / Referenz | `—` |
| [Watermelon UI](https://ui.watermelon.sh/) | [MIT](https://github.com/WatermelonCorp/watermellon-registry/blob/main/LICENSE) | Native Registry-Suche | `@watermelon` |
| [21st.dev](https://21st.dev/) | [restricted_or_mixed](https://21st.dev/llms.txt) | Autorlizenz je Item | `—` |
| [Cult UI](https://www.cult-ui.com/docs) | [MIT](https://github.com/nolly-studio/cult-ui/blob/main/LICENSE.md) | Native Registry-Suche | `@cult-ui` |
| [BoardUI](https://www.boardui.com/) | [MIT](https://github.com/BoardUI/boardui/blob/main/LICENSE) | Free-Item abrufbar; Index derzeit inkompatibel | `—` |
| [UIArc / Arc UI](https://uiarc.dev/) | [MIT](https://github.com/kuratlielia/arc-library/blob/main/LICENSE) | Native Registry-Suche | `@uiarc` |
| [404s Design](https://www.404s.design/) | [not_applicable](https://www.404s.design/) | Visuelle Referenz | `—` |
| [mcpcn (Shadcn Labs)](https://www.mcpcn.dev/) | [MIT](https://github.com/shadcn-labs/mcpcn/blob/main/LICENSE) | Native Registry-Suche | `@mcpcn` |
| [termcn (Shadcn Labs)](https://www.termcn.dev/) | [MIT](https://github.com/shadcn-labs/termcn/blob/main/LICENSE) | Native Registry-Suche | `@termcn` |
| [editorcn (Shadcn Labs)](https://www.rtecn.space/) | [MIT](https://github.com/shadcn-labs/editorcn/blob/main/LICENSE) | Native Registry-Suche | `@editorcn` |

### Relevante Korrekturen und Grenzen

- **Neue freie Quellen:** ObsidianUI, Pixel Perfect, Xevrion, Arise, EvilCharts, Atelier Free, useLayouts, Affect Free und Watermelon haben jetzt geprüfte MIT-Lizenzanker. Spectrum hat **Apache-2.0**, keine pauschale MIT-Lizenz. Beide Lizenzfamilien erlauben offene Weiterverwendung unter ihren jeweiligen Notice-Bedingungen; Abhängigkeiten und Assets bleiben separat zu prüfen.
- **Sora:** Die tatsächliche `LICENSE.md` unterscheidet originalen MIT-Code von Animate-UI-Ableitungen mit Commons Clause. Der öffentliche Index und ein Item sind abrufbar, aber die ganze Quelle ist nicht als durchgehend freie MIT-Registry aktiviert. Individuell nachgewiesener originaler MIT-Code bleibt ein späterer Kandidat.
- **Rare UI:** weiterhin MIT-Text mit Commons Clause und sichtbarer Attribution. **Originkit:** Die konkrete Domain dokumentiert eigene Weiterverbreitungsbeschränkungen. Eine ähnlich benannte MIT-GitHub-Quelle beweist keine Lizenz dieses Katalogs. **Kobra:** frei herunterladbare Auswahl laut Docs, jedoch restriktive Source-Publishing-Bedingungen und bei direkter Prüfung HTTP 403; keine verifizierte freie OSS-Ausnahme. **21st.dev:** individuelle Autorenlizenzen, Free/Pro und Kopierlimits. **Cue:** kuratierte Referenzen/Prompts mit Free/Paid-Zugang, keine allgemein freie Source-Registry nachgewiesen.
- **BoardUI:** Free-Quelle ist MIT, öffentlicher Index und `tree-view`-Item liefern HTTP 200; `shadcn view` besteht. `shadcn search` scheitert jedoch an sechs fehlenden `registry:file`-Zielen im Upstream-Index. Deshalb ist BoardUI im Katalog mit direkter Item-URL verfügbar, aber nicht in der gemeinsamen Namespace-Suche, die sonst insgesamt fehlschlagen kann. Kein reparierter oder nachgebauter Index wurde veröffentlicht.
- **Libraries.dev:** Die aktuelle Seite ist eine npm-Bibliothekssuite, nicht nur ein Verzeichnis. Öffentliche Core-Pakete haben MIT-Quellen; Paketlizenz einzeln prüfen, Pro/Studio bleibt ausgeschlossen. **PanelUI** ist MIT für React Native/Expo, kein DOM-Baukasten für Electron. **termcn** zielt inzwischen auf Ink/OpenTUI-Terminalrenderer; es ist für Terminalwerkzeuge suchbar, kein Ersatz für Relay-Web-Primitiven.
- **Atelier:** Free und Pro teilen den Namespace; `meta.pro` prüfen. Schon Free-Items können `agent-rules` als Registry-Abhängigkeit mitbringen, die `.agents/skills` und `.claude/skills` schreibt. Vor einem Import alle Zielpfade prüfen. WebGL-Provider, Lenis und globales Scroll-Verhalten sind kein implizit erlaubter Theme-Wechsel. Bei UIArc gelten die gleichen Grenzen für Foundation-Tokens und separat verfügbare Agent-Skills.
- **Namespaces:** `@pixel-perfect`, `@ariseui` und `@obsidianui` sind Projekt-Aliasse auf wirklich geprüfte öffentliche JSON-Endpoints; kein erfundener offizieller Namespace. pdfcn/mcpcn nutzen die kanonischen `www`-Adressen. Der alte editorcn-Host führt zum geprüften `www.rtecn.space`, dessen Agent-Dokumentation weiterhin `editorcn` nennt.

### Was die Prüfung tatsächlich belegt

Für jede der **17 konfigurierten Registries** wurden der öffentliche Index und mindestens ein echtes Item mit inline Source-Dateien ohne Account abgerufen. Jede bestand eine tatsächliche Suche mit dem aktuellen `npx shadcn@latest search <namespace> --limit 1 --json` im Projekt. Die HTTP- und CLI-Ergebnisse, Stichproben, Abhängigkeiten, Lizenzanker und SHA-256-Werte stehen in `artifacts/component-sources-2026-10-11.json`. BoardUI, Sora und Kobra sind dort mit ihren abweichenden Ergebnissen dokumentiert.

Indexzahlen enthalten auch Utilities, Themes, Beispiele und Blocks. Sie sind **keine** Anzahl individuell lizenzierter, sicherer oder im Browser geprüfter Komponenten. Keine Komponente, kein Paket, kein Skill und kein Theme wurde durch diesen Audit installiert. Der vorhandene Base-Nova-/Base-UI-Preset, Aliasse, Geist und `src/styles.css` blieben erhalten.

Für eine konkrete Suche:

```bash
npx shadcn@latest search --limit 100 --json
npx shadcn@latest search @spectrumui -q diff --json
npx shadcn@latest view @spectrumui/diff-view
```

Die gemeinsame Suche über die 17 expliziten Registries bestand ebenfalls (3.602 Indexeinträge; keine Komponenten-Qualitätszusage). Den eingebauten shadcn-Katalog separat mit `search @shadcn` abfragen. Für mehr Treffer `--offset` verwenden. Im MCP entsprechen dem `get_project_registries`, `search_items_in_registries` und `view_items_in_registries`. Pro-Namespaces, Token-Header und pauschale Installationen sind nicht Teil der Konfiguration.

## Komo UI als Referenz ergänzt — 13. Oktober 2026

[Komo UI](https://komo-ui.com/) ist auf Nutzerwunsch in `ui-sources.json` erfasst. Der aktuelle Abruf der Apex-Domain und der fortgesetzte www-Abruf lieferten HTTP 200, jedoch nur einen Hosting-Aktivierungsplatzhalter mit dem Titel **„Selamat, website komo-ui.com telah aktif!“**; `/llms.txt` lieferte 404. Damit sind weder ein nutzbarer Component-Katalog noch ein Original-Repository, ein Registry-/Item-Schema, CLI-Suche/Ansicht oder eine freie Itemlizenz belegt. Der Eintrag bleibt **Reference only / Lizenz unbekannt / Registry null**. Kein Namespace wird aus dem Domainnamen abgeleitet.

Der Katalog enthält damit **27 gelieferte Quellen plus drei separat auditierte Labs-Projekte = 30 Einträge**, davon **neun Reference-only-Quellen**. Die 17 explizit konfigurierten Drittanbieter-Registries und die 18 nativen Suchquellen einschließlich shadcn bleiben unverändert. `components.json` wurde nicht geändert. Die gemeinsame CLI-Suche besteht erneut (Exit 0, 3.605 Indexeinträge; kein individueller Komponenten-/Lizenznachweis).

Der erneute Quellenlauf unterscheidet 143 kanonische angefragte Original-URLs von zehn ausgeschlossenen, anfangs aus Kurznamen abgeleiteten Adressen; 96 der kanonischen URLs gehören direkt zu Komponenten-/Design-/Assetseiten, 47 zu ursprünglich geteilten Shortlinks, sozialen und unterstützenden Toolquellen. HTTP/Text-Abdeckung ist kein visueller Demo-Test. Neun ausgewählte Utility-Items wurden mit vollständigem Item-Source, Dependencies, aktuellen Lizenzankern und realem CLI `view` vertieft gelesen. Aus den Bibliotheken wurden keine Komponenten, Themes, Skills oder Dependencies installiert.
