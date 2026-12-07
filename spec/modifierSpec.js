const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { celluleConforme, indiceHoraire } = require('../src/traitements/modifier.js');
const { listerFichiersPla } = require('../src/traitements/conflits.js');

const RACINE = path.join(__dirname, '..');
const DONNEES = path.join(RACINE, 'data_SujetA');

// Lance la CLI avec `entree` sur l'entrée standard (réponse o/n).
// Renvoie la sortie et le code de retour.
function adom(args, entree = '') {
    try {
        const sortie = execFileSync('node', ['adom.js', ...args, '--no-color'],
            { cwd: RACINE, encoding: 'utf8', input: entree, stdio: ['pipe', 'pipe', 'pipe'] });
        return { code: 0, sortie: sortie.trim() };
    } catch (e) {
        return { code: e.status, sortie: (e.stdout + e.stderr).trim() };
    }
}

function lignes(fichier) {
    return fs.readFileSync(fichier, 'utf8').split('\r\n');
}

describe('SPEC_5 - Ajouter ou supprimer une intervention sans conflit', function () {
    let tmp;
    let dossier;
    let alberti;

    beforeEach(function () {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adom-'));
        dossier = path.join(tmp, 'data_SujetA');
        fs.cpSync(DONNEES, dossier, { recursive: true });
        alberti = path.join(dossier, 'planningDom', 'S21_52_Dom_Alberti.pla');
    });

    afterEach(function () {
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    it("exemple du cahier : refuse d'ajouter C. Gross le mardi à 06h30, déjà chez M. Jeannot", function () {
        const avant = fs.readFileSync(alberti, 'utf8');
        const r = adom(['modifier', 'S21_52_Dom_Alberti.pla', '--dossier', dossier,
            '--ajouter', 'Infirmiere (C. Gross)', '--jour', 'mardi', '--de', '06:30', '--a', '07:00']);

        expect(r.sortie).toBe(
            'Verification des plannings pour les semaines 21 a 52...\n'
            + "[REFUS] Impossible d'ajouter l'intervention : C. Gross intervient deja chez M. Jeannot\n"
            + '        le mardi de 06h30 a 07h00 (fichier S21_52_Int_Gross.pla, ligne 16).');
        expect(r.code).toBe(1);
        expect(fs.readFileSync(alberti, 'utf8')).toBe(avant);
    });

    it('ajoute une intervention sans conflit et écrit le fichier de sortie au format .pla', function () {
        const sortie = path.join(tmp, 'S21_52_Dom_Alberti.pla');
        const r = adom(['modifier', alberti, '--dossier', dossier,
            '--ajouter', 'Repas(Sodoxa)', '--jour', 'mardi', '--de', '13:00', '--a', '13:30', '--sortie', sortie]);

        expect(r.code).toBe(0);
        expect(r.sortie).toContain('Aucun conflit detecte.');
        const avant = lignes(alberti);
        const apres = lignes(sortie);
        expect(apres.length).toBe(50);
        expect(apres[28]).toBe('vide;Repas(Sodoxa);vide;vide;vide;vide;vide;'); // ligne 29 = 13h00
        expect(apres.filter((l, i) => l !== avant[i]).length).toBe(1);
    });

    it("ne remplace pas le fichier d'origine sans confirmation explicite (SPEC_NF_6)", function () {
        const avant = fs.readFileSync(alberti, 'utf8');
        const args = ['modifier', alberti, '--dossier', dossier, '--supprimer', '--jour', 'lundi', '--de', '11:00', '--a', '11:30'];

        const refuse = adom(args, 'n\n');
        expect(refuse.sortie).toContain("Modification annulee : aucun fichier n'a ete modifie.");
        expect(fs.readFileSync(alberti, 'utf8')).toBe(avant);

        const accepte = adom(args, 'o\n');
        expect(accepte.code).toBe(0);
        expect(lignes(alberti)[24]).toBe('vide;Repas(Sodoxa);Repas(Sodoxa);Repas(Sodoxa);Repas(Sodoxa);Repas(Sodoxa);Repas(Sodoxa);');
    });

    it('refuse un ajout sur un créneau déjà occupé', function () {
        const r = adom(['modifier', alberti, '--dossier', dossier,
            '--ajouter', 'Repas(Sodoxa)', '--jour', 'lundi', '--de', '11:00', '--a', '11:30']);
        expect(r.code).toBe(1);
        expect(r.sortie).toContain('[REFUS] Impossible d\'ajouter l\'intervention : le creneau contient deja "Repas(Sodoxa)"');
    });

    it("refuse un ajout qui crée une ubiquité avec le planning d'un autre domicile", function () {
        const test = path.join(tmp, 'test');
        fs.mkdirSync(test);
        fs.copyFileSync(path.join(DONNEES, 'planningDom', 'S20_Dom_Alberti.pla'), path.join(test, 'S20_Dom_Alberti.pla'));
        const vide = ['### M. Dupuis -- 12, rue Haute, 99117 Tiloint', 'lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche']
            .concat(Array(48).fill('vide;vide;vide;vide;vide;vide;vide;'));
        fs.writeFileSync(path.join(test, 'S20_Dom_Dupuis.pla'), vide.join('\r\n'));

        const r = adom(['modifier', 'S20_Dom_Dupuis.pla', '--dossier', test,
            '--ajouter', 'Infirmière (C. Gross)', '--jour', 'lundi', '--de', '06:30', '--a', '07:00']);
        expect(r.sortie).toBe(
            'Verification des plannings pour la semaine 20...\n'
            + "[REFUS] Impossible d'ajouter l'intervention : C. Gross intervient deja chez M. Alberti\n"
            + '        le lundi de 06h30 a 07h00 (fichier S20_Dom_Alberti.pla, ligne 16).');
    });

    it("accepte l'ajout quand le planning de l'intervenant est vide sur ce créneau, puis l'autre vue peut suivre", function () {
        const gross = path.join(dossier, 'planningInterv', 'S21_52_Int_Gross.pla');

        const r1 = adom(['modifier', alberti, '--dossier', dossier,
            '--ajouter', 'Infirmière (C. Gross)', '--jour', 'mardi', '--de', '14:00', '--a', '15:00'], 'o\n');
        expect(r1.code).toBe(0);
        expect(r1.sortie).toContain('[AVERTISSEMENT] S21_52_Int_Gross.pla ne prevoit pas encore cette intervention');

        const r2 = adom(['modifier', gross, '--dossier', dossier,
            '--ajouter', 'M. Alberti (55 bis, rue Pinel, 99117 Tiloint)', '--jour', 'mardi', '--de', '14:00', '--a', '15:00'], 'o\n');
        expect(r2.code).toBe(0);
        expect(r2.sortie).not.toContain('AVERTISSEMENT');

        expect(adom(['conflits', dossier, '--semaine', '21']).sortie)
            .toContain('Aucun conflit detecte entre les plannings charges.');
    });

    it("refuse un ajout chez un bénéficiaire qui reçoit déjà quelqu'un d'autre à ce créneau", function () {
        // Le lundi à 11h00, M. Alberti reçoit Repas(Sodoxa) dans son planning.
        const r = adom(['modifier', 'S21_52_Int_Gross.pla', '--dossier', dossier,
            '--ajouter', 'M. Alberti (55 bis, rue Pinel, 99117 Tiloint)', '--jour', 'lundi', '--de', '11:00', '--a', '11:30']);
        expect(r.code).toBe(1);
        expect(r.sortie).toContain("[REFUS] Impossible d'ajouter l'intervention : M. Alberti recoit deja Repas(Sodoxa)\n"
            + '        le lundi de 11h00 a 11h30 (fichier S21_52_Dom_Alberti.pla, ligne 25).');
    });

    it("accepte Indisponible dans un planning d'intervenant", function () {
        const sortie = path.join(tmp, 'S21_52_Int_Gross.pla');
        const r = adom(['modifier', 'S21_52_Int_Gross.pla', '--dossier', dossier,
            '--ajouter', 'Indisponible', '--jour', 'mercredi', '--de', '14:00', '--a', '15:00', '--sortie', sortie]);
        expect(r.code).toBe(0);
        expect(lignes(sortie)[30].split(';')[2]).toBe('Indisponible');
    });

    describe('gestion des erreurs', function () {
        function erreur(...options) {
            return adom(['modifier', alberti, '--dossier', dossier, ...options]);
        }

        it('rejette un texte non conforme à la grammaire ABNF', function () {
            const r = erreur('--ajouter', 'Repas Sodoxa', '--jour', 'lundi', '--de', '01:00', '--a', '01:30');
            expect(r.code).toBe(1);
            expect(r.sortie).toContain('non conforme a la grammaire ABNF');
        });

        it('rejette des horaires invalides', function () {
            expect(erreur('--ajouter', 'Repas(Sodoxa)', '--jour', 'lundi', '--de', '07:15', '--a', '08:00').sortie)
                .toContain('Horaire invalide pour --de : "07:15"');
            expect(erreur('--ajouter', 'Repas(Sodoxa)', '--jour', 'lundi', '--de', '08:00', '--a', '07:00').sortie)
                .toContain("L'heure de fin (07:00) doit etre apres l'heure de debut (08:00).");
        });

        it('refuse de modifier un fichier invalide', function () {
            const r = adom(['modifier', 'S20_Int_Gross.pla', '--dossier', dossier, '--supprimer', '--jour', 'lundi', '--de', '01:00', '--a', '02:00']);
            expect(r.sortie).toContain('S20_Int_Gross.pla est invalide');
        });
    });

    describe('conversion des horaires en lignes', function () {
        it('06:30 est le créneau 13 (ligne 16), 23:30 le créneau 47 (ligne 50)', function () {
            expect(indiceHoraire('06:30', false)).toBe(13);
            expect(indiceHoraire('23:30', false)).toBe(47);
            expect(indiceHoraire('00:00', true)).toBe(48);
            expect(indiceHoraire('07:15', false)).toBeNull();
        });
    });

    describe('format des cellules (ABNF)', function () {
        it('accepte toutes les cellules des fichiers fournis par Adom', function () {
            for (const f of listerFichiersPla(DONNEES)) {
                const type = f.includes('_Dom_') ? 'Dom' : 'Int';
                for (const ligne of fs.readFileSync(f, 'utf8').split(/\r?\n/).slice(2)) {
                    for (const cellule of ligne.split(';').slice(0, 7)) {
                        if (cellule === 'vide' || cellule === '') continue;
                        expect(celluleConforme(type, cellule)).withContext(`${path.basename(f)} : ${cellule}`).toBe(true);
                    }
                }
            }
        });

        it('rejette une cellule du mauvais type de planning', function () {
            expect(celluleConforme('Int', 'Infirmière (C. Gross)')).toBe(false);
            expect(celluleConforme('Dom', 'M. Alberti (55 bis, rue Pinel, 99117 Tiloint)')).toBe(false);
        });
    });
});
