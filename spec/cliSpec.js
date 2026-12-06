const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const RACINE = path.join(__dirname, '..');

// Lance la CLI sans couleurs. Renvoie la sortie et le code de retour.
function adom(...args) {
    try {
        const sortie = execFileSync('node', ['adom.js', ...args, '--no-color'],
            { cwd: RACINE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        return { code: 0, sortie: sortie.trim() };
    } catch (e) {
        return { code: e.status, sortie: (e.stdout + e.stderr).trim() };
    }
}

describe("Exemples d'execution du cahier des charges (SPEC_1, SPEC_2, SPEC_3, SPEC_6)", function () {

    it('SPEC_1 : verifier ./data_SujetA', function () {
        const r = adom('verifier', './data_SujetA');
        expect(r.sortie).toBe([
            'Analyse de 6 fichiers dans ./data_SujetA :',
            '[OK]  planningDom/S1_19_Dom_Alberti.pla (Domicile : M. Alberti, semaines 1 a 19)',
            '[OK]  planningDom/S20_Dom_Alberti.pla (Domicile : M. Alberti, semaine 20)',
            '[OK]  planningDom/S21_52_Dom_Alberti.pla (Domicile : M. Alberti, semaines 21 a 52)',
            '[OK]  planningInterv/S1_19_Int_Gros.pla (Intervenant : C. Gross, semaines 1 a 19)',
            '[ERREUR] planningInterv/S20_Int_Gross.pla  Ligne 18 : valeur surnumeraire "8h" apres la 7e cellule',
            '[OK]  planningInterv/S21_52_Int_Gross.pla (Intervenant : C. Gross, semaines 21 a 52)',
            'Bilan : 5 fichiers valides, 1 fichier en erreur.'
        ].join('\n'));
        expect(r.code).toBe(1);
    });

    it('SPEC_1 : chemin introuvable', function () {
        const r = adom('verifier', './inexistant');
        expect(r.sortie).toBe('Erreur : Chemin introuvable : ./inexistant');
        expect(r.code).toBe(1);
    });

    it('SPEC_2 : afficher Alberti --semaine 20', function () {
        const r = adom('afficher', 'Alberti', '--semaine', '20');
        const lignes = r.sortie.split('\n');
        expect(lignes[0]).toBe('Planning de M. Alberti (55 bis, rue Pinel, 99117 Tiloint) - Semaine 20 (S20_Dom_Alberti.pla)');
        expect(lignes[2]).toBe('- Mardi : 11h00-11h30 Repas(Sodoxa) | 18h00-18h30 Repas(Sodoxa)');
        expect(lignes[3]).toBe('- Mercredi : 10h30-11h00 Ambulance (Ambi2000)');
        expect(lignes[8]).toBe('Total : 19 interventions (24 creneaux de 30 min, soit 12h00).');
        expect(r.code).toBe(0);
    });

    it('SPEC_2 : accepte le nom avec sa civilite', function () {
        expect(adom('afficher', 'M. Alberti', '--semaine', '20').sortie)
            .toContain('Planning de M. Alberti');
    });

    it('SPEC_2 : nom inconnu, avec rappel des noms disponibles', function () {
        const r = adom('afficher', 'Dupont', '--semaine', '20');
        expect(r.sortie).toBe('Erreur : Nom inconnu : "Dupont". Noms disponibles : M. Alberti, C. Gross.');
        expect(r.code).toBe(1);
    });

    it('SPEC_2 : semaine non couverte', function () {
        const r = adom('afficher', 'Alberti', '--semaine', '53');
        expect(r.sortie).toBe('Erreur : Aucun planning disponible pour M. Alberti sur la semaine 53.');
        expect(r.code).toBe(1);
    });

    it('SPEC_3 : disponibilités Alberti "C. Gross"', function () {
        const r = adom('disponibilités', 'Alberti', 'C. Gross', '--semaine', '21', '--jour', 'mardi', '--de', '07:00', '--a', '19:00');
        expect(r.sortie).toBe([
            'Creneaux libres communs entre M. Alberti et C. Gross (Semaine 21, mardi, 07h00-19h00) :',
            '- 07h00 a 10h30 (7 creneaux)',
            '- 11h30 a 18h00 (13 creneaux)',
            '- 18h30 a 19h00 (1 creneau)'
        ].join('\n'));
    });

    it('SPEC_6 : exporter-ics avec un nom de fichier seul', function () {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adom-'));
        try {
            const sortie = path.join(tmp, 'alberti_S20.ics');
            const r = adom('exporter-ics', 'S20_Dom_Alberti.pla', '--annee', '2026', '--semaine', '20', '--sortie', sortie);
            expect(r.sortie).toBe("Exportation du planning de M. Alberti (semaine 20 de l'annee 2026)...\n"
                + `Fichier ${sortie} genere avec succes (19 evenements exportes en UTC, 24 creneaux regroupes).`);
            expect(fs.existsSync(sortie)).toBe(true);
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });
});
