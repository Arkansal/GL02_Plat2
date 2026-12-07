const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { chargerDossier } = require('../src/traitements/conflits.js');
const stats = require('../src/traitements/stats.js');

const RACINE = path.join(__dirname, '..');
const DONNEES = path.join(RACINE, 'data_SujetA');

function adom(args) {
    try {
        const sortie = execFileSync('node', ['adom.js', ...args, '--no-color'],
            { cwd: RACINE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        return { code: 0, sortie: sortie.trim() };
    } catch (e) {
        return { code: e.status, sortie: (e.stdout + e.stderr).trim() };
    }
}

describe("SPEC_8 - Générer les visualisations du rapport d'activité", function () {
    let tmp;
    let alberti;

    beforeAll(function () {
        const { plannings, rejets } = chargerDossier(DONNEES);
        alberti = stats.fichiersDuDomicile('Alberti', plannings, rejets);
    });

    beforeEach(function () {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adom-stats-'));
    });

    afterEach(function () {
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    it('exemple du cahier : intervenants par jour de M. Alberti en semaine 20', function () {
        const image = path.join(tmp, 'alberti_s20.svg');
        const r = adom(['stats', 'Alberti', '--type', 'intervenants-jour', '--semaine', '20', '--sortie', image]);

        expect(r.code).toBe(0);
        expect(r.sortie).toBe(
            "Calcul du nombre d'intervenants par jour pour M. Alberti (semaine 20) :\n"
            + 'Lundi : 4 | Mardi : 1 | Mercredi : 1 | Jeudi : 1 | Vendredi : 3 | Samedi : 1 | Dimanche : 2\n'
            + `Graphique enregistre dans ${image}`);
        const svg = fs.readFileSync(image, 'utf8');
        expect(svg.startsWith('<svg')).toBe(true);
        expect(svg).toContain('Intervenants par jour (M. Alberti, S20)');
    });

    it('figure 1 : 17 interventions en semaines 1 à 19, 19 en semaine 20, 22 ensuite, S53 non couverte en 2026', function () {
        const valeurs = stats.interventionsParSemaine(alberti, 2026);
        expect(valeurs.length).toBe(53);
        expect(valeurs.slice(0, 19).every(v => v.interventions === 17)).toBe(true);
        expect(valeurs[19].interventions).toBe(19);
        expect(valeurs.slice(20, 52).every(v => v.interventions === 22)).toBe(true);
        expect(valeurs[52].interventions).toBeNull();
    });

    it('le graphique des semaines affiche "S53 non couverte" au lieu d\'une barre à 0', function () {
        const image = path.join(tmp, 'alberti_2026.svg');
        const r = adom(['stats', 'Alberti', '--type', 'interventions-semaine', '--annee', '2026', '--sortie', image]);
        expect(r.code).toBe(0);
        expect(r.sortie).toContain('S20 : 19');
        expect(r.sortie).toContain('S53 : non couverte');
        expect(fs.readFileSync(image, 'utf8')).toContain('S53 non couverte');
    });

    it('compte une intervention par suite de créneaux identiques (19 en semaine 20, comme en SPEC_2)', function () {
        expect(stats.compterInterventions(stats.modeleDeLaSemaine(alberti, 20))).toBe(19);
    });

    it('sait si une année compte 52 ou 53 semaines ISO', function () {
        expect(stats.nombreSemainesISO(2026)).toBe(53);
        expect(stats.nombreSemainesISO(2025)).toBe(52);
        expect(stats.nombreSemainesISO(2020)).toBe(53);
    });

    describe('gestion des erreurs', function () {
        it('domicile introuvable', function () {
            const r = adom(['stats', 'Dupont', '--type', 'intervenants-jour', '--semaine', '20', '--sortie', path.join(tmp, 'x.svg')]);
            expect(r.code).toBe(1);
            expect(r.sortie).toBe('Erreur : Domicile introuvable : "Dupont". Domiciles disponibles : M. Alberti.');
        });

        it('semaine non couverte', function () {
            const r = adom(['stats', 'Alberti', '--type', 'intervenants-jour', '--semaine', '53', '--sortie', path.join(tmp, 'x.svg')]);
            expect(r.code).toBe(1);
            expect(r.sortie).toBe('Erreur : Aucun planning de M. Alberti ne couvre la semaine 53.');
        });

        it("erreur lors de l'écriture du fichier image", function () {
            const r = adom(['stats', 'Alberti', '--type', 'intervenants-jour', '--semaine', '20',
                '--sortie', path.join(tmp, 'absent', 'x.svg')]);
            expect(r.code).toBe(1);
            expect(r.sortie).toContain("Erreur : Impossible d'enregistrer le graphique");
            expect(r.sortie).toContain('ENOENT');
        });
    });
});
