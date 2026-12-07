const path = require('path');
const { execFileSync } = require('child_process');
const { lirePlanning, chargerDossier, analyserSemaine, formaterConflit } = require('../src/traitements/conflits.js');

const RACINE = path.join(__dirname, '..');
const ENTETE_JOURS = 'lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche';
const JOURS = ENTETE_JOURS.split(';');

// Construit le texte d'un .pla. `cellules` associe "lundi 06:30" à un contenu.
function pla(entete, cellules = {}) {
    const grille = Array.from({ length: 48 }, () => Array(7).fill('vide'));
    for (const [quand, texte] of Object.entries(cellules)) {
        const [jour, hhmm] = quand.split(' ');
        const [h, m] = hhmm.split(':').map(Number);
        grille[h * 2 + (m === 30 ? 1 : 0)][JOURS.indexOf(jour)] = texte;
    }
    return [entete, ENTETE_JOURS, ...grille.map(l => l.join(';') + ';')].join('\r\n');
}

function planning(nomFichier, entete, cellules) {
    const resultat = lirePlanning(nomFichier, pla(entete, cellules));
    if (!resultat.planning) throw new Error(`${nomFichier} : ${resultat.erreur}`);
    return resultat.planning;
}

// Lance la CLI sans couleurs et renvoie sa sortie.
function adom(...args) {
    return execFileSync('node', ['adom.js', ...args, '--no-color'], { cwd: RACINE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
        .replace(/\u001b\[\d+m/g, '').trim();
}

const ALBERTI = '### M. Alberti -- 55 bis, rue Pinel, 99117 Tiloint';
const DUPUIS = '### M. Dupuis -- 12, rue Haute, 99117 Tiloint';
const GROSS = '### C. Gross -- Infirmière';
const MARIE = '### A. Marie -- Aide-ménagère';
const CHEZ_ALBERTI = 'M. Alberti (55 bis, rue Pinel, 99117 Tiloint)';

describe('SPEC_4 - Détecter les conflits entre plannings', function () {

    describe('exemples d\'exécution du cahier des charges', function () {

        it('semaine 19 sur les fichiers d\'Adom : aucun conflit', function () {
            expect(adom('conflits', './data_SujetA', '--semaine', '19')).toBe(
                'Analyse des conflits pour la semaine 19 (S1_19_Dom_Alberti.pla, S1_19_Int_Gros.pla) :\n'
                + 'Aucun conflit detecte entre les plannings charges.');
        });

        it('semaine 20 sur ./test_conflits : une ubiquité de C. Gross', function () {
            expect(adom('conflits', './test_conflits', '--semaine', '20')).toBe(
                '[CONFLIT - UBIQUITE] Semaine 20, lundi 06h30-07h00 (ligne 16) :\n'
                + '  C. Gross est prevue simultanement chez M. Alberti (S20_Dom_Alberti.pla) et M. Dupuis (S20_Dom_Dupuis.pla).\n'
                + 'Bilan : 1 conflit detecte.');
        });
    });

    describe('gestion des erreurs', function () {
        it('refuse un numéro de semaine invalide', function () {
            expect(() => adom('conflits', './data_SujetA', '--semaine', '54')).toThrow();
            expect(() => adom('conflits', './data_SujetA', '--semaines', '30-21')).toThrow();
        });

        it('avertit quand aucun fichier ne couvre la semaine demandée', function () {
            expect(adom('conflits', './data_SujetA', '--semaine', '53'))
                .toBe('[AVERTISSEMENT] Aucun fichier valide ne couvre la semaine 53.');
        });

        it('signale le fichier invalide qui couvre la semaine, sans le prendre en compte', function () {
            const sortie = adom('conflits', './data_SujetA', '--semaine', '20');
            expect(sortie).toContain('S20_Int_Gross.pla est invalide (Ligne 18 : valeur surnumeraire "8h" apres la 7e cellule)');
            expect(sortie).toContain('un seul planning valide (S20_Dom_Alberti.pla)');
        });
    });

    describe('les trois types de conflits', function () {

        it('1. ubiquité : un même intervenant dans deux domiciles au même créneau', function () {
            const plannings = [
                planning('S20_Dom_Alberti.pla', ALBERTI, { 'mardi 11:00': 'Repas(Sodoxa)' }),
                planning('S20_Dom_Dupuis.pla', DUPUIS, { 'mardi 11:00': 'Repas(Sodoxa)' })
            ];
            const { conflits } = analyserSemaine(plannings, 20);
            expect(conflits.length).toBe(1);
            expect(conflits[0].type).toBe('UBIQUITE');
            expect(conflits[0].intervenant).toBe('Sodoxa');
        });

        it('2. double affectation : deux intervenants chez le même bénéficiaire au même créneau', function () {
            const plannings = [
                planning('S20_Int_Gross.pla', GROSS, { 'jeudi 09:00': CHEZ_ALBERTI }),
                planning('S20_Int_Marie.pla', MARIE, { 'jeudi 09:00': CHEZ_ALBERTI })
            ];
            const { conflits } = analyserSemaine(plannings, 20);
            expect(conflits.length).toBe(1);
            expect(conflits[0].type).toBe('DOUBLE_AFFECTATION');
            expect(formaterConflit(conflits[0], 20)).toBe(
                '[CONFLIT - DOUBLE AFFECTATION] Semaine 20, jeudi 09h00-09h30 (ligne 21) :\n'
                + '  C. Gross (S20_Int_Gross.pla) et A. Marie (S20_Int_Marie.pla) sont prevus simultanement chez M. Alberti.');
        });

        it('3. incohérence : I noté chez D dans le fichier du domicile mais pas dans le sien', function () {
            const plannings = [
                planning('S20_Dom_Alberti.pla', ALBERTI, { 'vendredi 08:30': 'Ménage (A. Marie)' }),
                planning('S20_Int_Marie.pla', MARIE, {})
            ];
            const { conflits } = analyserSemaine(plannings, 20);
            expect(conflits.length).toBe(1);
            expect(formaterConflit(conflits[0], 20)).toBe(
                '[CONFLIT - INCOHERENCE ENTRE VUES] Semaine 20, vendredi 08h30-09h00 (ligne 20) :\n'
                + '  S20_Dom_Alberti.pla indique "Ménage (A. Marie)" mais S20_Int_Marie.pla indique "vide".');
        });

        it('3. incohérence : I noté chez D dans son fichier mais pas dans celui du domicile', function () {
            const plannings = [
                planning('S20_Dom_Alberti.pla', ALBERTI, {}),
                planning('S20_Int_Gross.pla', GROSS, { 'dimanche 23:30': CHEZ_ALBERTI })
            ];
            const { conflits } = analyserSemaine(plannings, 20);
            expect(conflits.length).toBe(1);
            expect(conflits[0].type).toBe('INCOHERENCE');
            expect(formaterConflit(conflits[0], 20)).toContain('dimanche 23h30-00h00 (ligne 50)');
        });

        it('un conflit par créneau : une heure en double donne deux conflits', function () {
            const plannings = [
                planning('S20_Dom_Alberti.pla', ALBERTI, { 'lundi 14:30': 'AuxMedicoPsy(J. Derenne)', 'lundi 15:00': 'AuxMedicoPsy(J. Derenne)' }),
                planning('S20_Dom_Dupuis.pla', DUPUIS, { 'lundi 14:30': 'AuxMedicoPsy(J. Derenne)', 'lundi 15:00': 'AuxMedicoPsy(J. Derenne)' })
            ];
            expect(analyserSemaine(plannings, 20).conflits.map(c => c.k)).toEqual([29, 30]);
        });

        it('aucun conflit quand les deux vues concordent', function () {
            const plannings = [
                planning('S20_Dom_Alberti.pla', ALBERTI, { 'lundi 06:30': 'Infirmière (C. Gross)' }),
                planning('S20_Int_Gross.pla', GROSS, { 'lundi 06:30': CHEZ_ALBERTI })
            ];
            expect(analyserSemaine(plannings, 20).conflits).toEqual([]);
        });
    });

    it('ne compare que les fichiers qui couvrent la semaine analysée', function () {
        const { plannings } = chargerDossier(path.join(RACINE, 'data_SujetA'));
        expect(analyserSemaine(plannings, 21).fichiers).toEqual(['S21_52_Dom_Alberti.pla', 'S21_52_Int_Gross.pla']);
    });
});
