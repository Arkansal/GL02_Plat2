const path = require('path');

describe("SPEC_6 - Export d'un planning .pla au format iCalendar", function () {

    beforeAll(function () {
        this.exp = require('../src/ics/IcsExporter.js');
        this.dom = (f) => path.join(__dirname, '..', 'data_SujetA', 'planningDom', f);
        this.int = (f) => path.join(__dirname, '..', 'data_SujetA', 'planningInterv', f);
    });

    describe("calcul des semaines ISO 8601", function () {

        it("compte 53 semaines en 2026 et 52 en 2025", function () {
            expect(this.exp.nbSemainesIso(2026)).toBe(53);
            expect(this.exp.nbSemainesIso(2025)).toBe(52);
        });

        it("place le lundi de la semaine 1 de 2026 au 29/12/2025", function () {
            expect(this.exp.lundiIso(2026, 1).toISOString().slice(0, 10)).toBe('2025-12-29');
        });
    });

    describe("conversion heure de Paris -> UTC", function () {

        it("retire 2h en heure d'été", function () {
            expect(this.exp.parisVersUtc(2026, 4, 11, 6, 30).toISOString()).toBe('2026-05-11T04:30:00.000Z');
        });

        it("retire 1h en heure d'hiver (exemple du cahier : 30/10/2026 11h00)", function () {
            expect(this.exp.parisVersUtc(2026, 9, 30, 11, 0).toISOString()).toBe('2026-10-30T10:00:00.000Z');
        });

        it("accepte 24h00 (fin du dernier créneau) comme minuit le lendemain", function () {
            expect(this.exp.parisVersUtc(2026, 4, 11, 24, 0).toISOString()).toBe('2026-05-11T22:00:00.000Z');
        });
    });

    describe("pliage des lignes (RFC 5545)", function () {

        it("ne dépasse jamais 75 octets et ne coupe pas un caractère accentué", function () {
            const ligne = 'SUMMARY:' + 'é'.repeat(80);
            const plie = this.exp.plier(ligne);
            plie.split('\r\n').forEach((l) => expect(Buffer.byteLength(l)).not.toBeGreaterThan(75));
            expect(plie.replace(/\r\n /g, '')).toBe(ligne);
        });

        it("laisse intacte une ligne courte", function () {
            expect(this.exp.plier('VERSION:2.0')).toBe('VERSION:2.0');
        });
    });

    describe("export d'un planning", function () {

        it("retrouve l'exemple du cahier : Alberti S20 = 19 événements, 24 créneaux", function () {
            const r = this.exp.exporterIcs([this.dom('S20_Dom_Alberti.pla')], this.exp.joursDesSemaines(2026, 20, 20));
            expect(r.nbEvenements).toBe(19);
            expect(r.nbCreneaux).toBe(24);
            expect(r.ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBeTrue();
            expect(r.ics.endsWith('END:VCALENDAR\r\n')).toBeTrue();
        });

        it("produit l'événement du cahier (repas du vendredi 30/10/2026)", function () {
            const r = this.exp.exporterIcs([this.dom('S21_52_Dom_Alberti.pla')], this.exp.joursDesSemaines(2026, 44, 44));
            expect(r.ics).toContain('DTSTART:20261030T100000Z\r\nDTEND:20261030T103000Z');
            expect(r.ics).toContain('LOCATION:55 bis\\, rue Pinel\\, 99117 Tiloint');
        });

        it("signale la semaine 53 de 2026 non couverte sans rien inventer", function () {
            const r = this.exp.exporterIcs([this.dom('S21_52_Dom_Alberti.pla')], this.exp.joursDesSemaines(2026, 53, 53));
            expect(r.nonCouvertes).toEqual([53]);
            expect(r.ics).toBeNull();
        });

        it("recopie le SUMMARY exactement comme dans le fichier .pla", function () {
            const r = this.exp.exporterIcs([this.dom('S20_Dom_Alberti.pla')], this.exp.joursDesSemaines(2026, 20, 20));
            expect(r.ics).toContain('SUMMARY:Repas(Sodoxa)\r\n');
            expect(r.ics).toContain('SUMMARY:Ambulance (Ambi2000)\r\n');
        });
    });

    describe("période par dates (--du / --au)", function () {

        it("donne le même résultat que la semaine 20 pour du 11/05 au 17/05/2026", function () {
            const f = [this.dom('S20_Dom_Alberti.pla')];
            const parDates = this.exp.exporterIcs(f, this.exp.joursEntre('2026-05-11', '2026-05-17'), new Date(0));
            const parSemaine = this.exp.exporterIcs(f, this.exp.joursDesSemaines(2026, 20, 20), new Date(0));
            expect(parDates.ics).toBe(parSemaine.ics);
        });

        it("n'exporte que les jours demandés (un seul mercredi)", function () {
            const r = this.exp.exporterIcs([this.dom('S20_Dom_Alberti.pla')], this.exp.joursEntre('2026-05-13', '2026-05-13'));
            expect(r.nbEvenements).toBe(1);
            expect(r.ics).toContain('SUMMARY:Ambulance (Ambi2000)');
        });

        it("utilise l'année ISO pour les jours de fin décembre (29/12/2025 = semaine 1 de 2026)", function () {
            expect(this.exp.semaineIso(new Date(Date.UTC(2025, 11, 29)))).toEqual({ annee: 2026, semaine: 1 });
            expect(this.exp.semaineIso(new Date(Date.UTC(2026, 11, 31)))).toEqual({ annee: 2026, semaine: 53 });
        });
    });

    describe("gestion des erreurs", function () {

        it("refuse les semaines hors bornes (0, et 53 en 2025)", function () {
            expect(() => this.exp.joursDesSemaines(2026, 0, 0)).toThrowError(/Période invalide/);
            expect(() => this.exp.joursDesSemaines(2025, 53, 53)).toThrowError(/Période invalide/);
        });

        it("refuse une date impossible ou une période à l'envers", function () {
            expect(() => this.exp.joursEntre('2026-02-30', '2026-03-01')).toThrowError(/Date invalide/);
            expect(() => this.exp.joursEntre('20/05/2026', '2026-05-21')).toThrowError(/Date invalide/);
            expect(() => this.exp.joursEntre('2026-05-20', '2026-05-10')).toThrowError(/Période invalide/);
        });

        it("refuse un fichier .pla mal formé (ligne 18 de S20_Int_Gross.pla)", function () {
            expect(() => this.exp.exporterIcs([this.int('S20_Int_Gross.pla')], [])).toThrowError(/mal formé/);
        });

        it("refuse de mélanger un domicile et un intervenant", function () {
            const f = [this.dom('S20_Dom_Alberti.pla'), this.int('S1_19_Int_Gros.pla')];
            expect(() => this.exp.exporterIcs(f, [])).toThrowError(/même domicile/);
        });
    });
});
