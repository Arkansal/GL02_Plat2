# Adom – traitement des plannings PlanInfo

Outil en ligne de commande, écrit en JavaScript pour Node.js, qui complète le logiciel PlanInfo de l'association d'aide à domicile Adom. Il lit et valide les plannings hebdomadaires au format `.pla`, affiche un planning, recherche des créneaux libres, détecte les conflits entre plannings, modifie un planning sans créer de conflit, échange des plannings au format iCalendar et produit les graphiques du rapport d'activité.

Le projet est réalisé dans le cadre du module GL02 (UTT) et suit le cahier des charges « Logiciel de traitement des plannings de l'association Adom » (sujet A, équipe NARC'OS, version 1.0). Les références de type `SPEC_n` et `SPEC_NF_n` renvoient aux exigences de ce cahier.

## Fonctionnalités

Les huit exigences fonctionnelles du cahier des charges sont disponibles :

- SPEC_1 – Charger et valider des fichiers `.pla` : commande `verifier`.
- SPEC_2 – Consulter le planning d'une semaine : commande `afficher`.
- SPEC_3 – Rechercher des interventions et des créneaux libres communs : commande `disponibilités` (ou `disponibilites`).
- SPEC_4 – Détecter les conflits entre plannings : commande `conflits`.
- SPEC_5 – Ajouter ou supprimer une intervention sans conflit : commande `modifier`.
- SPEC_6 – Exporter un planning au format iCalendar : commande `exporter-ics`.
- SPEC_7 – Importer le calendrier iCalendar d'un intervenant : commande `importer-ics`.
- SPEC_8 – Générer les graphiques du rapport d'activité : commande `stats`.

## Installation

Le projet a été testé avec Node.js 26.

```bash
npm install
```

L'export des graphiques au format PNG utilise le paquet `canvas`, déclaré en dépendance facultative. Si son installation échoue, toutes les commandes restent utilisables et les graphiques peuvent être exportés en SVG.

## Utilisation

```bash
node adom.js <commande> [arguments] [options]
node adom.js --help
node adom.js <commande> --help
```

Les plannings d'exemple se trouvent dans `./data_SujetA`, qui est le dossier utilisé par défaut. `verifier` et `conflits` reçoivent le fichier ou le dossier en argument ; les autres commandes acceptent l'option `--dossier` (`--plannings` pour `importer-ics`). Les sous-dossiers sont parcourus.

Une commande qui échoue, ou une modification refusée, se termine avec le code de retour 1. L'option globale `--no-color` désactive les couleurs.

### `verifier` – charger et valider des plannings (SPEC_1)

```bash
node adom.js verifier <fichier.pla | dossier>
```

Chaque fichier est analysé avec la grammaire du format `.pla`. La commande indique pour chaque fichier s'il est valide, avec le domicile ou l'intervenant et les semaines couvertes, ou bien ses erreurs avec le numéro de ligne. L'analyse se poursuit après un fichier invalide ; le code de retour vaut 1 si au moins un fichier est en erreur.

```
$ node adom.js verifier ./data_SujetA
Analyse de 6 fichiers dans ./data_SujetA :
[OK]  planningDom/S1_19_Dom_Alberti.pla (Domicile : M. Alberti, semaines 1 a 19)
[OK]  planningDom/S20_Dom_Alberti.pla (Domicile : M. Alberti, semaine 20)
[OK]  planningDom/S21_52_Dom_Alberti.pla (Domicile : M. Alberti, semaines 21 a 52)
[OK]  planningInterv/S1_19_Int_Gros.pla (Intervenant : C. Gross, semaines 1 a 19)
[ERREUR] planningInterv/S20_Int_Gross.pla  Ligne 18 : valeur surnumeraire "8h" apres la 7e cellule
[OK]  planningInterv/S21_52_Int_Gross.pla (Intervenant : C. Gross, semaines 21 a 52)
Bilan : 5 fichiers valides, 1 fichier en erreur.
```

Les options `-s, --show-symbols` et `-t, --show-tokenize` affichent le détail de la lecture.

### `afficher` – consulter un planning (SPEC_2)

```bash
node adom.js afficher <nom> --semaine <n> [--jour <jour>] [--dossier <chemin>]
```

`<nom>` désigne le bénéficiaire ou l'intervenant, avec ou sans civilité : `Alberti`, `"M. Alberti"` ou `Gross`. Le planning de la semaine demandée est affiché jour par jour ; les créneaux consécutifs identiques sont regroupés en une seule intervention, et chaque cellule est reprise telle qu'elle est écrite dans le fichier. L'option `--jour` limite l'affichage à un jour.

```
$ node adom.js afficher Alberti --semaine 20
Planning de M. Alberti (55 bis, rue Pinel, 99117 Tiloint) - Semaine 20 (S20_Dom_Alberti.pla)
- Lundi : 06h30-07h00 Infirmière (C. Gross) | 10h30-11h00 Infirmière (M. Champs) | 11h00-11h30 Repas(Sodoxa) | 14h30-15h30 AuxMedicoPsy(J. Derenne) | 18h00-18h30 Repas(Sodoxa)
- Mardi : 11h00-11h30 Repas(Sodoxa) | 18h00-18h30 Repas(Sodoxa)
...
Total : 19 interventions (24 creneaux de 30 min, soit 12h00).
```

Un nom inconnu provoque une erreur qui rappelle les noms disponibles. Une semaine qu'aucun planning de la personne ne couvre est signalée.

### `disponibilités` – rechercher des interventions et des créneaux libres (SPEC_3)

```bash
node adom.js disponibilités <personne> [<personne>...] --semaine <n> [--jour <jour>] [--de HH:MM --a HH:MM] [--dossier <chemin>]
node adom.js disponibilités --recherche <texte> --semaine <n> [--jour <jour>] [--dossier <chemin>]
```

La commande s'écrit aussi `disponibilites`, sans accent. Avec une ou plusieurs personnes, elle liste les créneaux libres communs dans la plage horaire indiquée. Avec `--recherche`, elle liste les interventions dont le texte contient le critère (nom d'un intervenant ou d'un service). Si rien ne correspond, elle affiche « Aucun créneau correspondant ».

```
$ node adom.js disponibilités Alberti "C. Gross" --semaine 21 --jour mardi --de 07:00 --a 19:00
Creneaux libres communs entre M. Alberti et C. Gross (Semaine 21, mardi, 07h00-19h00) :
- 07h00 a 10h30 (7 creneaux)
- 11h30 a 18h00 (13 creneaux)
- 18h30 a 19h00 (1 creneau)
```

### `conflits` – détecter les conflits (SPEC_4)

```bash
node adom.js conflits <dossier> --semaine <n>
node adom.js conflits <dossier> --semaines <a-b>
```

Pour chaque semaine, la commande compare les plannings des domiciles et des intervenants qui la couvrent. Elle détecte trois types de conflits, créneau par créneau :

- **ubiquité** : un même intervenant est prévu dans deux domiciles au même créneau ;
- **double affectation** : deux plannings d'intervenants prévoient une intervention chez le même bénéficiaire au même créneau ;
- **incohérence entre vues** : le planning du domicile cite un intervenant sur un créneau, mais le planning de cet intervenant ne cite pas ce domicile, ou l'inverse.

Chaque conflit est affiché avec la semaine, le jour, l'horaire, les fichiers concernés et le numéro de ligne. Aucun fichier n'est modifié.

```
$ node adom.js conflits ./data_SujetA --semaine 19
Analyse des conflits pour la semaine 19 (S1_19_Dom_Alberti.pla, S1_19_Int_Gros.pla) :
Aucun conflit detecte entre les plannings charges.

$ node adom.js conflits ./test_conflits --semaine 20
[CONFLIT - UBIQUITE] Semaine 20, lundi 06h30-07h00 (ligne 16) :
  C. Gross est prevue simultanement chez M. Alberti (S20_Dom_Alberti.pla) et M. Dupuis (S20_Dom_Dupuis.pla).
Bilan : 1 conflit detecte.
```

Un avertissement est affiché quand aucun fichier ne couvre la semaine demandée, quand un seul planning valide la couvre, ou quand un fichier invalide la couvre.

### `modifier` – ajouter ou supprimer une intervention (SPEC_5)

```bash
node adom.js modifier <cible> --ajouter "<texte>" --jour <jour> --de HH:MM --a HH:MM [--sortie <fichier.pla>]
node adom.js modifier <cible> --supprimer --jour <jour> --de HH:MM --a HH:MM [--sortie <fichier.pla>]
```

- `<cible>` : chemin d'un fichier `.pla`, nom d'un fichier présent dans le dossier de plannings, ou nom de la personne si un seul planning lui correspond.
- `--ajouter "<texte>"` : intervention à ajouter, `Service (Prestataire)` pour un domicile, `Civilité Nom (adresse)` ou `Indisponible` pour un intervenant.
- `--supprimer` : remplace les cellules visées par `vide`.
- `--jour` : jour de la semaine, de `lundi` à `dimanche`.
- `--de`, `--a` : heures de début et de fin, en multiples de 30 minutes. `--a 00:00` désigne minuit en fin de journée.
- `--sortie` : fichier à écrire ; par défaut, le fichier modifié.
- `--dossier` : dossier des autres plannings à vérifier, `./data_SujetA` par défaut.

Pour un ajout, le texte est contrôlé avec la grammaire ABNF du format `.pla` et les cellules visées doivent valoir `vide`. La modification est ensuite simulée en mémoire et soumise à la détection de conflits sur toutes les semaines couvertes par le fichier. Si un conflit apparaît, l'ajout est refusé et le fichier reste inchangé.

```
$ node adom.js modifier S21_52_Dom_Alberti.pla --ajouter "Infirmiere (C. Gross)" --jour mardi --de 06:30 --a 07:00
Verification des plannings pour les semaines 21 a 52...
[REFUS] Impossible d'ajouter l'intervention : C. Gross intervient deja chez M. Jeannot
        le mardi de 06h30 a 07h00 (fichier S21_52_Int_Gross.pla, ligne 16).
```

Un fichier existant n'est jamais remplacé sans confirmation (SPEC_NF_6) : la commande demande `Confirmer ? (o/n)` et seule la réponse `o` déclenche l'écriture. Le fichier est écrit au format `.pla` (50 lignes, séparateurs `;`, fins de ligne CRLF) ; les lignes non modifiées sont recopiées à l'identique.

### `exporter-ics` – exporter au format iCalendar (SPEC_6)

```bash
node adom.js exporter-ics <fichier.pla> [<fichier.pla>...] --semaine <n> --annee <AAAA> --sortie <fichier.ics>
node adom.js exporter-ics <fichier.pla> [<fichier.pla>...] --semaines <a-b> --annee <AAAA> --sortie <fichier.ics>
node adom.js exporter-ics <fichier.pla> [<fichier.pla>...] --du <AAAA-MM-JJ> --au <AAAA-MM-JJ> --sortie <fichier.ics>
```

Les fichiers donnés doivent concerner un même domicile ou un même intervenant. Ils sont désignés par leur chemin ou par leur seul nom ; un nom seul est cherché dans le dossier `--dossier` (`./data_SujetA` par défaut). La période est exprimée en semaines ISO ou en dates. Chaque intervention devient un événement `VEVENT` :

- les créneaux consécutifs identiques forment un seul événement ;
- les heures, saisies en heure de Paris, sont converties en UTC ;
- l'`UID` est construit à partir de la semaine, du jour, du créneau et du planning, et reste identique d'un export à l'autre ;
- le fichier respecte la RFC 5545 : fins de ligne CRLF, lignes repliées à 75 octets, caractères spéciaux échappés.

```
$ node adom.js exporter-ics S20_Dom_Alberti.pla --annee 2026 --semaine 20 --sortie alberti_S20.ics
Exportation du planning de M. Alberti (semaine 20 de l'annee 2026)...
Fichier alberti_S20.ics genere avec succes (19 evenements exportes en UTC, 24 creneaux regroupes).
```

### `importer-ics` – importer un calendrier iCalendar (SPEC_7)

```bash
node adom.js importer-ics <fichier.ics> --intervenant "<I. Nom>" --du <AAAA-MM-JJ> --au <AAAA-MM-JJ> --sortie <dossier> [--metier <metier>] [--plannings <dossier>]
```

La commande lit le calendrier d'un intervenant libéral et crée un nouveau planning `.pla` par semaine ISO concernée, dans le dossier `--sortie`. Pour chaque événement de la période :

- un événement dont le titre a la forme `Civilité Nom (adresse)` devient une intervention chez ce bénéficiaire ; tout autre événement devient `Indisponible` ;
- une durée qui ne tombe pas sur une demi-heure est arrondie au créneau supérieur, avec un avertissement ;
- un événement sur une journée entière est rejeté ;
- les répétitions `RRULE` quotidiennes et hebdomadaires sont développées ;
- un créneau déjà occupé dans un planning existant (`--plannings`) est signalé comme conflit et n'est pas importé.

Chaque nouvelle grille part du planning existant de l'intervenant pour la semaine concernée. Un récapitulatif est affiché avant toute écriture, qui n'a lieu qu'après confirmation. Un fichier déjà présent n'est jamais écrasé. L'option `--metier` n'est utile que si l'intervenant n'a encore aucun planning.

```
$ node adom.js importer-ics spec/fixtures/agenda_gross.ics --intervenant "C. Gross" --du 2026-11-02 --au 2026-11-08 --sortie ./import
Analyse de spec/fixtures/agenda_gross.ics : 2 evenements VEVENT trouves.
- Evenement 1 : "M. Dumont (7, rue Tierce, 99120 Yers)" le jeudi 05/11 de 09h00 a 09h45
  [AVERTISSEMENT] Duree de 45 min arrondie au creneau superieur (60 min : 09h00-10h00).
- Evenement 2 : "Journee formation" le mercredi 04/11 (journee entiere sans heure)
  [REJET] Evenement sur journee entiere incompatible avec les creneaux de 30 minutes.
Recapitulatif : 2 detectes, 1 importable, 1 avertissement, 1 rejete, 0 conflit.
Confirmer l'integration dans le planning ? (o/n) : o
Importation terminee : fichier import/S45_Int_Gross.pla cree (semaine 45).
```

### `stats` – graphiques du rapport d'activité (SPEC_8)

```bash
node adom.js stats <domicile> --type interventions-semaine --sortie <fichier.svg|fichier.png> [--annee AAAA]
node adom.js stats <domicile> --type intervenants-jour --semaine <n> --sortie <fichier.svg|fichier.png>
```

- `interventions-semaine` : nombre d'interventions pour chaque semaine ISO de l'année. Des créneaux consécutifs identiques d'une même journée comptent pour une intervention. Une semaine qu'aucun planning ne couvre est indiquée « non couverte » au lieu d'une barre à 0.
- `intervenants-jour` : nombre d'intervenants distincts chaque jour de la semaine choisie, d'après les prestataires notés entre parenthèses.

L'option `--annee` fixe le nombre de semaines ISO de l'année (52 ou 53) ; elle vaut l'année en cours par défaut. Les valeurs calculées sont affichées dans le terminal, et le graphique est produit avec Vega-Lite.

```
$ node adom.js stats Alberti --type intervenants-jour --semaine 20 --sortie alberti_s20.svg
Calcul du nombre d'intervenants par jour pour M. Alberti (semaine 20) :
Lundi : 4 | Mardi : 1 | Mercredi : 1 | Jeudi : 1 | Vendredi : 3 | Samedi : 1 | Dimanche : 2
Graphique enregistre dans alberti_s20.svg
```

## Format des plannings `.pla`

Le nom d'un fichier indique les semaines couvertes et le type de vue : `S20_Dom_Alberti.pla` couvre la semaine 20 du domicile de M. Alberti, `S21_52_Int_Gross.pla` les semaines 21 à 52 de l'intervenante C. Gross.

Un fichier compte 50 lignes, encodées en UTF-8 :

- ligne 1 : l'en-tête, `### M. Alberti -- 55 bis, rue Pinel, 99117 Tiloint` pour un domicile ou `### C. Gross -- Infirmière` pour un intervenant ;
- ligne 2 : `lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche` ;
- lignes 3 à 50 : un créneau de 30 minutes par ligne, de 00h00 (ligne 3) à 23h30 (ligne 50), soit 7 cellules, chacune suivie d'un `;`.

Une cellule vaut `vide`, une prestation `Service (Prestataire)` dans un planning de domicile, ou `Civilité Nom (adresse)` ou `Indisponible` dans un planning d'intervenant.

## Données fournies

- `data_SujetA/` : les six plannings d'exemple fournis par Adom, répartis entre `planningDom/` et `planningInterv/`. Le fichier `S20_Int_Gross.pla` contient une anomalie volontaire à la ligne 18 (une huitième valeur `8h`) ; il est signalé comme invalide et n'est pas pris en compte.
- `test_conflits/` : jeu de test qui reproduit l'exemple de conflit d'ubiquité du cahier des charges. Le domicile de M. Dupuis et son adresse sont fictifs.
- `spec/fixtures/` : calendriers iCalendar utilisés par les tests de `importer-ics`.

## Choix d'interprétation

Le cahier des charges laisse certains points ouverts. Les choix suivants ont été retenus :

- **Messages sans accents** : les messages du terminal reprennent la forme des exemples du cahier des charges, écrits sans accents.
- **Option `--a`** : la bibliothèque Caporal n'accepte pas d'option longue d'une seule lettre. `adom.js` convertit `--a` en `-a` avant l'analyse des arguments ; la syntaxe du cahier reste utilisable telle quelle.
- **Options `--dossier`, `--plannings` et `--annee`** : elles ne figurent pas dans le cahier des charges. `--dossier` et `--plannings` indiquent où chercher les plannings ; `--annee` permet à `stats` de savoir si l'année compte 52 ou 53 semaines ISO.
- **Fichiers qui se chevauchent** : si deux fichiers couvrent la même personne pour une même semaine, le premier dans l'ordre des chemins est utilisé et un avertissement est affiché.
- **Ajout face à une case vide de l'autre vue** : appliquée à la lettre, la détection d'incohérence bloquerait tout ajout, car le planning du domicile et celui de l'intervenant attendraient chacun que l'autre soit mis à jour en premier. Un ajout est donc accepté quand la case correspondante de l'autre planning est vide, et la commande indique le fichier à compléter. L'ajout reste refusé quand cette case est occupée.

## Tests

```bash
npm test
```

Les tests Jasmine (`spec/`) vérifient notamment que les exemples d'exécution du cahier des charges produisent exactement la sortie attendue. Les tests qui écrivent des fichiers travaillent sur une copie temporaire des données.

## Organisation du code

```
adom.js                 point d'entrée de la CLI
src/
  pla/                  format PlanInfo
    PlaParser.js
    methodeCli.js
  traitements/          traitements sur les plannings
    conflits.js
    modifier.js
    stats.js
  ics/                  format iCalendar
    IcsParser.js
    VEvent.js
    IcsExporter.js
    IcsImporter.js
spec/                   tests Jasmine
  fixtures/             calendriers .ics utilisés par les tests
data_SujetA/            plannings d'exemple fournis par Adom
test_conflits/          jeu de test de l'exemple de conflit du cahier
```

- `adom.js` : point d'entrée de la CLI (Caporal), qui lit les options, affiche les résultats et demande les confirmations.
- `src/pla/PlaParser.js` : analyseur du format `.pla` (SPEC_1).
- `src/pla/methodeCli.js` : fonctions communes à `afficher` et `disponibilités` : conversion des horaires, lecture des noms de fichiers, regroupement des créneaux (SPEC_2, SPEC_3).
- `src/traitements/conflits.js` : chargement des plannings et détection des conflits (SPEC_4).
- `src/traitements/modifier.js` : contrôle et préparation d'une modification, écriture du fichier (SPEC_5).
- `src/traitements/stats.js` : calcul des statistiques et export des graphiques Vega-Lite (SPEC_8).
- `src/ics/IcsParser.js`, `src/ics/VEvent.js` : analyseur du format iCalendar et représentation d'un événement.
- `src/ics/IcsExporter.js` : conversion d'un planning en calendrier iCalendar (SPEC_6).
- `src/ics/IcsImporter.js` : conversion d'un calendrier iCalendar en planning `.pla` (SPEC_7).

Les modules de traitement renvoient des données mises en forme par `adom.js`, ce qui permet de les réutiliser dans une autre interface (SPEC_NF_1).

## Licence

Distribué sous licence MIT. Voir le fichier [LICENSE](LICENSE).
