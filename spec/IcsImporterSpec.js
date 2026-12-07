const fs = require('fs');
const os = require('os');
const path = require('path');

// Construit un calendrier minimal autour des propriétés VEVENT données.
const calendrier = (...evenements) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//FR']
    .concat(...evenements.map((props, i) => ['BEGIN:VEVENT', `UID:test-${i}`, 'DTSTAMP:20261028T080000Z', ...props, 'END:VEVENT']))
    .concat(['END:VCALENDAR']).join('\r\n');

describe("SPEC_7 - Import du calendrier iCalendar d'un intervenant libéral", function () {

    beforeAll(function () {
        this.imp = require('../src/ics/IcsImporter.js');
        this.PlaParser = require('../src/pla/PlaParser.js');
        this.racine = path.join(__dirname, '..');
        // Analyse sur la semaine 45 de 2026 (02/11 au 08/11), comme l'exemple du cahier.
        this.analyser = (...evenements) => this.imp.analyserIcs(calendrier(...evenements), '2026-11-02', '2026-11-08');
        this.creneaux = (evt) => evt.occurrences.map((o) => o.creneaux.map((c) => c.k));
    });

    describe("lecture des durées et des règles de répétition", function () {

        it("lit les durées iCalendar (PT45M, P1DT2H, P1W)", function () {
            expect(this.imp.lireDuree('PT45M')).toBe(45 * 60000);
            expect(this.imp.lireDuree('P1DT2H')).toBe(26 * 3600000);
            expect(this.imp.lireDuree('P1W')).toBe(7 * 24 * 3600000);
        });

        it("refuse une durée vide ou mal formée", function () {
            expect(() => this.imp.lireDuree('P')).toThrowError(/invalide/);
            expect(() => this.imp.lireDuree('PT')).toThrowError(/invalide/);
            expect(() => this.imp.lireDuree('45min')).toThrowError(/invalide/);
        });

        it("rejette les règles RRULE non prises en charge au lieu de les interpréter", function () {
            expect(() => this.imp.lireRrule('FREQ=MONTHLY')).toThrowError(/non prise en charge/);
            expect(() => this.imp.lireRrule('FREQ=WEEKLY;BYDAY=1MO')).toThrowError(/non pris en charge/);
            expect(() => this.imp.lireRrule('FREQ=DAILY;COUNT=2;UNTIL=20261231')).toThrowError(/COUNT et UNTIL/);
        });
    });

    describe("analyse du fichier (exemple du cahier : agenda_gross.ics)", function () {

        beforeAll(function () {
            const texte = fs.readFileSync(path.join(__dirname, 'fixtures', 'agenda_gross.ics'), 'utf8');
            this.exemple = this.imp.analyserIcs(texte, '2026-11-02', '2026-11-08');
        });

        it("détecte les 2 événements VEVENT", function () {
            expect(this.exemple.nbDetectes).toBe(2);
            expect(this.exemple.nbInvalides).toBe(0);
        });

        it("arrondit 09h00-09h45 au créneau supérieur (09h00-10h00) avec avertissement", function () {
            const dumont = this.exemple.evenements[0];
            expect(dumont.libelle).toBe('le jeudi 05/11 de 09h00 a 09h45');
            expect(dumont.avertissements[0]).toContain('Duree de 45 min arrondie au creneau superieur (60 min : 09h00-10h00)');
            expect(this.creneaux(dumont)).toEqual([[18, 19]]);
            expect(dumont.cellule).toBe('M. Dumont (7, rue Tierce, 99120 Yers)');
        });

        it("rejette l'événement sur journée entière", function () {
            const formation = this.exemple.evenements[1];
            expect(formation.libelle).toBe('le mercredi 04/11 (journee entiere sans heure)');
            expect(formation.rejet).toMatch(/journee entiere/);
        });
    });

    describe("fuseaux horaires et fin d'événement", function () {

        it("convertit une heure UTC (Z) en heure de Paris", function () {
            const evt = this.analyser(['DTSTART:20261105T080000Z', 'DTEND:20261105T083000Z']).evenements[0];
            expect(this.creneaux(evt)).toEqual([[18]]);
        });

        it("convertit une heure avec TZID étranger (New York 03h00 = Paris 09h00)", function () {
            const evt = this.analyser(['DTSTART;TZID=America/New_York:20261105T030000', 'DTEND;TZID=America/New_York:20261105T033000']).evenements[0];
            expect(this.creneaux(evt)).toEqual([[18]]);
        });

        it("lit DTEND dans son propre fuseau (début Paris 10h00, fin 09h30 UTC = 10h30 Paris)", function () {
            const evt = this.analyser(['DTSTART;TZID=Europe/Paris:20261105T100000', 'DTEND:20261105T093000Z']).evenements[0];
            expect(evt.rejet).toBeNull();
            expect(this.creneaux(evt)).toEqual([[20]]);
        });

        it("rejette un fuseau horaire inconnu", function () {
            const evt = this.analyser(['DTSTART;TZID=Mars/Olympus:20261105T090000', 'DTEND;TZID=Mars/Olympus:20261105T093000']).evenements[0];
            expect(evt.rejet).toMatch(/Fuseau horaire inconnu/);
        });

        it("calcule la fin avec DURATION (75 min = 3 créneaux)", function () {
            const evt = this.analyser(['DTSTART:20261105T090000', 'DURATION:PT1H15M']).evenements[0];
            expect(this.creneaux(evt)).toEqual([[18, 19, 20]]);
        });

        it("met 30 min par défaut sans DTEND ni DURATION, avec avertissement", function () {
            const evt = this.analyser(['DTSTART:20261105T090000']).evenements[0];
            expect(this.creneaux(evt)).toEqual([[18]]);
            expect(evt.avertissements[0]).toMatch(/duree par defaut de 30 min/);
        });

        it("rejette un événement dont la fin est avant le début (ICS-09)", function () {
            const analyse = this.analyser(['DTSTART:20261105T090000', 'DTEND:20261105T080000']);
            expect(analyse.nbInvalides).toBe(1);
            expect(analyse.evenements).toEqual([]);
        });
    });

    describe("récurrences (RRULE, EXDATE)", function () {

        it("développe FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4 sur la période", function () {
            const evt = this.imp.analyserIcs(calendrier(['DTSTART:20261102T140000', 'DTEND:20261102T143000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4']),
                '2026-11-01', '2026-11-30').evenements[0];
            expect(evt.occurrences.length).toBe(4);
            expect(evt.occurrences.map((o) => new Date(o.debutUtc).toISOString().slice(0, 10)))
                .toEqual(['2026-11-02', '2026-11-04', '2026-11-09', '2026-11-11']);
        });

        it("retire une date EXDATE sans décaler COUNT (RFC 5545)", function () {
            const evt = this.imp.analyserIcs(calendrier(['DTSTART:20261102T140000', 'DTEND:20261102T143000',
                'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4', 'EXDATE:20261104T140000']), '2026-11-01', '2026-11-30').evenements[0];
            expect(evt.occurrences.length).toBe(3);
        });

        it("lit EXDATE dans son propre fuseau (09h00 New York = 14h00 UTC)", function () {
            const evt = this.imp.analyserIcs(calendrier(['DTSTART:20261102T140000Z', 'DTEND:20261102T143000Z',
                'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4', 'EXDATE;TZID=America/New_York:20261104T090000']), '2026-11-01', '2026-11-30').evenements[0];
            expect(evt.occurrences.length).toBe(3);
        });

        it("lit un export de type Google Agenda (VTIMEZONE, VALARM, lignes repliées)", function () {
            const analyse = this.imp.analyserIcs(fs.readFileSync(path.join(__dirname, 'fixtures', 'agenda_google.ics'), 'utf8'), '2026-11-02', '2026-11-08');
            expect(analyse.nbInvalides).toBe(0);
            const evt = analyse.evenements[0];
            expect(evt.cellule).toBe('Mme Martin (12 rue de la Paix, 10000 Troyes)');
            // Lundi 17h00 gardé, jeudi retiré par l'EXDATE.
            expect(evt.occurrences.map((o) => new Date(o.debutUtc).toISOString())).toEqual(['2026-11-02T16:00:00.000Z']);
        });

        it("s'arrête à UNTIL et ne garde que les jours de la période", function () {
            const evt = this.analyser(['DTSTART:20261102T080000', 'DTEND:20261102T083000', 'RRULE:FREQ=DAILY;UNTIL=20261104T235959Z']).evenements[0];
            expect(evt.occurrences.length).toBe(3);
            const longue = this.analyser(['DTSTART:20261001T080000', 'DTEND:20261001T083000', 'RRULE:FREQ=DAILY']).evenements[0];
            expect(longue.occurrences.length).toBe(7);
        });

        it("rejette un événement récurrent non pris en charge (FREQ=MONTHLY)", function () {
            const evt = this.analyser(['DTSTART:20261102T080000', 'DTEND:20261102T083000', 'RRULE:FREQ=MONTHLY']).evenements[0];
            expect(evt.rejet).toMatch(/FREQ=MONTHLY non prise en charge/);
        });
    });

    describe("structure du fichier", function () {

        it("refuse un fichier sans VERSION:2.0", function () {
            const texte = calendrier(['DTSTART:20261105T090000']).replace('VERSION:2.0\r\n', '');
            expect(() => this.imp.analyserIcs(texte, '2026-11-02', '2026-11-08')).toThrowError(/VERSION:2.0/);
        });

        it("refuse un fichier sans aucun VEVENT", function () {
            const texte = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//FR\r\nEND:VCALENDAR';
            expect(() => this.imp.analyserIcs(texte, '2026-11-02', '2026-11-08')).toThrowError(/Aucun evenement VEVENT/);
        });
    });

    describe("intégration dans le planning et conflits", function () {

        beforeAll(function () {
            const exp = require('../src/ics/IcsExporter.js');
            this.modeles = [exp.chargerModele(path.join(this.racine, 'data_SujetA', 'planningInterv', 'S21_52_Int_Gross.pla'))];
        });

        it("garde le planning existant de la semaine et y ajoute l'intervention importée", function () {
            const analyse = this.analyser(['DTSTART:20261105T090000', 'DTEND:20261105T100000', 'SUMMARY:M. Dumont (7\\, rue Tierce\\, 99120 Yers)']);
            const prep = this.imp.preparerImport(analyse, 'C. Gross', this.modeles);
            expect(prep.conflits).toEqual([]);
            expect(prep.semaines.length).toBe(1);
            expect(prep.semaines[0].nomFichier).toBe('S45_Int_Gross.pla');
            const grid = prep.semaines[0].grid;
            expect(grid[18][3].texte).toBe('M. Dumont (7, rue Tierce, 99120 Yers)');
            expect(grid[13][3].texte).toBe('M. Jeannot (5, rue Parnas, 99117 Tiloint)');
        });

        it("signale un conflit avec le planning existant et n'écrase rien", function () {
            const analyse = this.analyser(['DTSTART:20261104T063000', 'DTEND:20261104T070000', 'SUMMARY:Rendez-vous perso']);
            const prep = this.imp.preparerImport(analyse, 'C. Gross', this.modeles);
            expect(prep.conflits.length).toBe(1);
            expect(prep.conflits[0].source).toBe('S21_52_Int_Gross.pla, ligne 16');
            expect(prep.conflits[0].texte).toBe('M. Jeannot (5, rue Parnas, 99117 Tiloint)');
            expect(prep.semaines).toEqual([]);
        });

        it("signale un conflit avec un planning de domicile où l'intervenant est prévu", function () {
            const grid = Array.from({ length: 48 }, () => Array(7).fill(null));
            grid[20][3] = { service: 'Infirmière', prestataire: 'C. Gross', texte: 'Infirmière (C. Gross)' };
            const domicile = { type: 'Dom', debut: 1, fin: 52, fichier: 'S1_52_Dom_Test.pla', header: { civilite: 'M.', nom: 'Test' }, grid };
            const analyse = this.analyser(['DTSTART:20261105T100000', 'DTEND:20261105T103000']);
            const prep = this.imp.preparerImport(analyse, 'C. Gross', this.modeles.concat([domicile]));
            expect(prep.conflits.length).toBe(1);
            expect(prep.conflits[0].texte).toBe('Infirmière (C. Gross) chez M. Test');
        });

        it("remplace un texte libre par Indisponible (protection des données)", function () {
            const analyse = this.analyser(['DTSTART:20261105T090000', 'DTEND:20261105T093000', 'SUMMARY:Dentiste perso']);
            const prep = this.imp.preparerImport(analyse, 'C. Gross', this.modeles);
            expect(prep.semaines[0].grid[18][3].texte).toBe('Indisponible');
        });

        it("demande le métier d'un intervenant sans planning existant", function () {
            const analyse = this.analyser(['DTSTART:20261105T090000', 'DTEND:20261105T093000']);
            expect(() => this.imp.preparerImport(analyse, 'M. Champs', this.modeles)).toThrowError(/--metier/);
            expect(this.imp.preparerImport(analyse, 'M. Champs', this.modeles, 'Infirmier').enTete).toBe('### M. Champs -- Infirmier');
        });

        it("refuse un intervenant mal écrit", function () {
            expect(() => this.imp.preparerImport({ evenements: [] }, 'Gross', this.modeles)).toThrowError(/invalide/);
        });
    });

    describe("écriture du nouveau fichier .pla", function () {

        beforeEach(function () {
            this.dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'spec7-'));
            const exp = require('../src/ics/IcsExporter.js');
            const modeles = [exp.chargerModele(path.join(this.racine, 'data_SujetA', 'planningInterv', 'S21_52_Int_Gross.pla'))];
            const analyse = this.analyser(['DTSTART:20261105T090000', 'DTEND:20261105T100000', 'SUMMARY:M. Dumont (7\\, rue Tierce\\, 99120 Yers)']);
            this.prep = this.imp.preparerImport(analyse, 'C. Gross', modeles);
        });

        afterEach(function () {
            fs.rmSync(this.dossier, { recursive: true, force: true });
        });

        it("écrit un fichier relu sans erreur par PlaParser (50 lignes, pas de saut final)", function () {
            const [cree] = this.imp.ecrireImport(this.prep, this.dossier);
            const contenu = fs.readFileSync(cree.chemin, 'utf8');
            expect(path.basename(cree.chemin)).toBe('S45_Int_Gross.pla');
            expect(contenu.split('\r\n').length).toBe(50);
            expect(contenu.endsWith(';')).toBeTrue();
            const parser = new this.PlaParser('Int', false, false);
            parser.parse(contenu);
            expect(parser.errorCount).toBe(0);
            expect(parser.grid[18][3].texte).toBe('M. Dumont (7, rue Tierce, 99120 Yers)');
        });

        it("refuse d'écraser un fichier existant et ne modifie rien", function () {
            const chemin = path.join(this.dossier, 'S45_Int_Gross.pla');
            fs.writeFileSync(chemin, 'ancien contenu');
            expect(() => this.imp.ecrireImport(this.prep, this.dossier)).toThrowError(/existe deja/);
            expect(fs.readFileSync(chemin, 'utf8')).toBe('ancien contenu');
            expect(fs.readdirSync(this.dossier)).toEqual(['S45_Int_Gross.pla']);
        });
    });
});
