# Adom – traitement des plannings PlanInfo

Outil en ligne de commande, écrit en JavaScript pour Node.js, qui complète le logiciel PlanInfo de l'association d'aide à domicile Adom. Il lit les plannings hebdomadaires au format `.pla`, détecte les conflits entre plannings, modifie un planning sans créer de conflit et produit les graphiques du rapport d'activité.

Le projet est réalisé dans le cadre du module GL02 (UTT) et suit le cahier des charges « Logiciel de traitement des plannings de l'association Adom » (sujet A, équipe NARC'OS, version 1.0). Les références de type `SPEC_n` et `SPEC_NF_n` renvoient aux exigences de ce cahier.

## État d'avancement

Disponibles :

- SPEC_4 – Détecter les conflits entre plannings : commande `conflits`.
- SPEC_5 – Ajouter ou supprimer une intervention sans conflit : commande `modifier`.
- SPEC_8 – Générer les graphiques du rapport d'activité : commande `stats`.

À venir :

- SPEC_1 – Charger et valider des fichiers `.pla` : commande `verifier`. L'analyseur `PlaParser.js` est déjà disponible.
- SPEC_2 – Consulter un planning : commande `afficher`.
- SPEC_3 – Rechercher des interventions et des créneaux libres : commande `disponibilités`.
- SPEC_6 – Exporter un planning au format iCalendar : commande `exporter-ics`.
- SPEC_7 – Importer un calendrier iCalendar : commande `importer-ics`. L'analyseur `IcsParser.js` est déjà disponible.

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

Les commandes `modifier` et `stats` cherchent les plannings dans `./data_SujetA` par défaut. L'option `--dossier` permet d'en indiquer un autre.

Une commande qui échoue, ou une modification refusée, se termine avec le code de retour 1.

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

Une cellule vaut `vide`, une prestation `Service (Prestataire)` dans un planning de domicile, ou `Civilité Nom (adresse)` dans un planning d'intervenant.

## Données fournies

- `data_SujetA/` : les six plannings d'exemple fournis par Adom. Le fichier `S20_Int_Gross.pla` contient une anomalie volontaire à la ligne 18 (une huitième valeur `8h`) ; il est signalé comme invalide et n'est pas pris en compte.
- `test_conflits/` : jeu de test qui reproduit l'exemple de conflit d'ubiquité du cahier des charges. Le domicile de M. Dupuis et son adresse sont fictifs.

## Choix d'interprétation

Le cahier des charges laisse certains points ouverts. Les choix suivants ont été retenus :

- **Messages sans accents** : les messages du terminal reprennent la forme des exemples du cahier des charges, écrits sans accents.
- **Option `--a`** : la bibliothèque Caporal n'accepte pas d'option longue d'une seule lettre. `adom.js` convertit `--a` en `-a` avant l'analyse des arguments ; la syntaxe du cahier reste utilisable telle quelle.
- **Options `--dossier` et `--annee`** : elles ne figurent pas dans le cahier des charges. `--dossier` indique où chercher les plannings des commandes `modifier` et `stats` ; `--annee` permet de savoir si l'année compte 52 ou 53 semaines ISO.
- **Fichiers qui se chevauchent** : si deux fichiers couvrent la même personne pour une même semaine, le premier dans l'ordre des chemins est utilisé et un avertissement est affiché.
- **Ajout face à une case vide de l'autre vue** : appliquée à la lettre, la détection d'incohérence bloquerait tout ajout, car le planning du domicile et celui de l'intervenant attendraient chacun que l'autre soit mis à jour en premier. Un ajout est donc accepté quand la case correspondante de l'autre planning est vide, et la commande indique le fichier à compléter. L'ajout reste refusé quand cette case est occupée.

## Tests

```bash
npm test
```

Les tests Jasmine (`spec/`) vérifient notamment que les exemples d'exécution du cahier des charges produisent exactement la sortie attendue. Les tests de `modifier` travaillent sur une copie temporaire des données.

## Organisation du code

- `adom.js` : point d'entrée de la CLI (Caporal), qui lit les options, affiche les résultats et demande les confirmations.
- `conflits.js` : chargement des plannings et détection des conflits (SPEC_4).
- `modifier.js` : contrôle et préparation d'une modification, écriture du fichier (SPEC_5).
- `stats.js` : calcul des statistiques et export des graphiques Vega-Lite (SPEC_8).
- `PlaParser.js` : analyseur du format `.pla`.
- `IcsParser.js`, `VEvent.js` : analyseur du format iCalendar et représentation d'un événement.
- `spec/` : tests Jasmine.

Les modules métier ne produisent aucun affichage : ils renvoient des données mises en forme par `adom.js`, ce qui permet de les réutiliser dans une autre interface (SPEC_NF_1).

## Licence

Distribué sous licence MIT. Voir le fichier [LICENSE](LICENSE).
