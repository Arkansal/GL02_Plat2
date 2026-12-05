// SPEC_5 : ajouter ou supprimer une intervention avec contrôle de non-conflit
// (cahier des charges, section 5.6)
//
// Traitements :
//   1. vérification du texte de la cellule selon le format du planning ;
//   2. conversion des heures de début et de fin en indices de lignes (3 à 50) ;
//   3. ajout : les cellules visées doivent valoir "vide" ; la modification est
//      simulée en mémoire, puis soumise à la vérification des conflits (SPEC_4) ;
//   4. suppression : les cellules visées sont remplacées par "vide" ;
//   5. écriture de la grille mise à jour au format .pla (50 lignes, séparateurs ;).
//
// Le module prépare le nouveau contenu sans l'écrire : l'écriture est faite
// par la CLI, après confirmation de l'utilisateur (SPEC_NF_6).

const fs = require('fs');
const path = require('path');
const {
    JOURS, NB_CRENEAUX, cle, heure, listerFichiersPla,
    lirePlanning, chargerDossier, analyserSemaine, formaterConflit
} = require('./conflits.js');

// ---------------------------------------------------------------------
// 1. Format des cellules (grammaire ABNF du format .pla, section 5.10.1)
// ---------------------------------------------------------------------

const LETTRE = '[A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u00FF]';
const MOT = `${LETTRE}(?:${LETTRE}|[-'])*`;
const NOM = `${MOT}(?: ${MOT})*`;
const ORGANISME = `${LETTRE}(?:${LETTRE}|[0-9])*`;
const IDENTITE = `(?:${ORGANISME}|${LETTRE}\\. ${NOM})`;
const CIVILITE = '(?:M\\.|Mme\\.|Mme)';
const VOIE = `${MOT}(?: (?:${MOT}|[0-9]+))*`;
const VILLE = `${MOT}(?:[ -]${MOT})*`;
const ADRESSE = `[0-9]{1,4}(?: (?:bis|ter|quater))?, ${VOIE}, [0-9]{5} ${VILLE}`;

// prestation   = service [SP] "(" identite ")"
const PRESTATION = new RegExp(`^${MOT} ?\\(${IDENTITE}\\)$`);
// beneficiaire = civilite SP nom SP "(" adresse ")"
const BENEFICIAIRE = new RegExp(`^${CIVILITE} ${NOM} \\(${ADRESSE}\\)$`);

function celluleConforme(type, texte) {
    if (type === 'Dom') return PRESTATION.test(texte);
    return BENEFICIAIRE.test(texte) || texte === 'Indisponible';
}

// ---------------------------------------------------------------------
// 2. Horaires
// ---------------------------------------------------------------------

// "06:30" donne l'indice de créneau 13. Une fin à "00:00" ou "24:00" vaut
// minuit (indice 48). Renvoie null si l'horaire n'est pas un multiple de 30 min.
function indiceHoraire(texte, estFin) {
    const m = String(texte).trim().match(/^(\d{2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (min !== 0 && min !== 30) return null;
    if (estFin && (h === 0 || h === 24) && min === 0) return NB_CRENEAUX;
    if (h > 23) return null;
    return h * 2 + min / 30;
}

// ---------------------------------------------------------------------
// Recherche du fichier ciblé
// ---------------------------------------------------------------------

// La cible est un chemin, un nom de fichier cherché dans le dossier de
// plannings, ou le nom d'une personne ("Alberti", "C. Gross").
function trouverFichier(cible, dossier) {
    if (fs.existsSync(cible) && fs.statSync(cible).isFile()) return cible;
    if (!fs.existsSync(dossier)) throw new Error(`Fichier introuvable : ${cible}`);

    const fichiers = listerFichiersPla(dossier);
    let trouves;
    if (cible.endsWith('.pla')) {
        trouves = fichiers.filter(f => path.basename(f) === path.basename(cible));
    } else {
        trouves = fichiers.filter(f => {
            const lu = lirePlanning(f, fs.readFileSync(f, 'utf8'));
            if (!lu.planning) return false;
            const nom = lu.planning.nom;
            return cle(nom) === cle(cible) || cle(nom.replace(/^\S+ /, '')) === cle(cible);
        });
    }

    if (trouves.length === 0) throw new Error(`Fichier introuvable : ${cible}`);
    if (trouves.length > 1) {
        throw new Error(`Plusieurs plannings correspondent a "${cible}" : `
            + `${trouves.map(f => path.basename(f)).join(', ')}. Indiquez le fichier a modifier.`);
    }
    return trouves[0];
}

// ---------------------------------------------------------------------
// Messages de refus
// ---------------------------------------------------------------------

// "M. Jeannot (5, rue Parnas, 99117 Tiloint)" donne "M. Jeannot".
function nomBeneficiaire(cellule) {
    return cellule.replace(/ \(.*$/, '');
}

// Pour un conflit apparu avec la modification, renvoie la raison du refus
// et le fichier de l'autre planning en cause.
function raisonsDuRefus(c, cible) {
    if (c.type === 'UBIQUITE') {
        return c.domiciles
            .filter(d => d.fichier !== cible.fichier)
            .map(d => ({ raison: `${c.intervenant} intervient deja chez ${d.nom}`, fichier: d.fichier }));
    }
    if (c.type === 'DOUBLE_AFFECTATION') {
        return c.intervenants
            .filter(i => i.fichier !== cible.fichier)
            .map(i => ({ raison: `${c.beneficiaire} recoit deja ${i.nom}`, fichier: i.fichier }));
    }
    if (c.type === 'INCOHERENCE' && cible.type === 'Dom') {
        const { nom, fichier, cellule } = c.intervenant;
        if (cellule === 'Indisponible') return [{ raison: `${nom} est indisponible`, fichier }];
        return [{ raison: `${nom} intervient deja chez ${nomBeneficiaire(cellule)}`, fichier }];
    }
    if (c.type === 'INCOHERENCE') {
        const { nom, fichier, cellule } = c.domicile;
        return [{ raison: `${nom} recoit deja ${cellule}`, fichier }];
    }
    return [];
}

// [3, 4, 5, 9] donne [[3, 5], [9, 9]]
function suites(nombres) {
    const tries = [...new Set(nombres)].sort((a, b) => a - b);
    const resultat = [];
    for (const n of tries) {
        const derniere = resultat[resultat.length - 1];
        if (derniere && derniere[1] === n - 1) derniere[1] = n;
        else resultat.push([n, n]);
    }
    return resultat;
}

function libelleLignes(debut, fin) {
    return debut === fin ? `ligne ${debut + 3}` : `lignes ${debut + 3} a ${fin + 3}`;
}

function libelleSemaines(debut, fin) {
    return debut === fin ? `la semaine ${debut}` : `les semaines ${debut} a ${fin}`;
}

// Regroupe les refus par raison et par fichier, puis par suite de créneaux.
function formaterRefus(refus, jour, semainesCible) {
    const groupes = new Map();
    for (const r of refus) {
        const id = `${r.raison}|${r.fichier}`;
        if (!groupes.has(id)) groupes.set(id, { ...r, creneaux: [], semaines: [] });
        groupes.get(id).creneaux.push(r.k);
        groupes.get(id).semaines.push(r.semaine);
    }

    const messages = [];
    for (const g of groupes.values()) {
        const semaines = suites(g.semaines);
        const toutes = semaines.length === 1 && semaines[0][0] === semainesCible[0] && semaines[0][1] === semainesCible[1];
        const precision = toutes ? '' : `, ${semaines.map(([a, b]) => a === b ? `semaine ${a}` : `semaines ${a} a ${b}`).join(', ')}`;
        for (const [debut, fin] of suites(g.creneaux)) {
            messages.push(`[REFUS] Impossible d'ajouter l'intervention : ${g.raison}\n`
                + `        le ${JOURS[jour]} de ${heure(debut)} a ${heure(fin + 1)} `
                + `(fichier ${g.fichier}, ${libelleLignes(debut, fin)}${precision}).`);
        }
    }
    return messages;
}

// ---------------------------------------------------------------------
// Préparation de la modification
// ---------------------------------------------------------------------

// options : { cible, dossier, action ('ajouter' | 'supprimer'), texte, jour, de, a }
// Lève une Error pour une entrée invalide. Sinon renvoie :
//   { refus: [messages], verification, avertissements }  si l'opération est refusée ;
//   { chemin, contenu, resume, verification, avertissements } si elle peut être écrite.
function preparerModification(options) {
    const { action, dossier } = options;

    // Entrées
    const chemin = trouverFichier(options.cible, dossier);
    const original = fs.readFileSync(chemin, 'utf8');
    const lu = lirePlanning(chemin, original);
    if (!lu.planning) {
        throw new Error(`${path.basename(chemin)} est invalide (${lu.erreur}) : corrigez-le avant de le modifier.`);
    }
    const cible = lu.planning;

    const jour = JOURS.indexOf(String(options.jour || '').trim().toLowerCase());
    if (jour === -1) throw new Error(`Jour invalide : "${options.jour}" (attendu lundi, mardi, ..., dimanche).`);

    const debut = indiceHoraire(options.de, false);
    const fin = indiceHoraire(options.a, true);
    if (debut === null) throw new Error(`Horaire invalide pour --de : "${options.de}" (format HH:MM, multiple de 30 minutes).`);
    if (fin === null) throw new Error(`Horaire invalide pour --a : "${options.a}" (format HH:MM, multiple de 30 minutes).`);
    if (fin <= debut) throw new Error(`L'heure de fin (${options.a}) doit etre apres l'heure de debut (${options.de}).`);

    let texte = null;
    if (action === 'ajouter') {
        texte = String(options.texte).normalize('NFC').trim();
        if (!celluleConforme(cible.type, texte)) {
            const attendu = cible.type === 'Dom'
                ? 'Service (Prestataire), par exemple "Infirmiere (C. Gross)"'
                : 'Beneficiaire (adresse) ou Indisponible, par exemple "M. Dumont (7, rue Tierce, 99120 Yers)"';
            throw new Error(`Texte de cellule non conforme a la grammaire ABNF du format .pla : "${texte}". `
                + `Attendu pour un planning ${cible.type === 'Dom' ? 'de domicile' : "d'intervenant"} : ${attendu}.`);
        }
    }

    // Modification des lignes 3 à 50 du fichier, le reste est recopié tel quel
    const lignes = original.replace(/^\uFEFF/, '').replace(/\r?\n$/, '').split(/\r?\n/);
    const occupes = [];
    let dejaVides = 0;
    for (let k = debut; k < fin; k++) {
        const n = k + 2; // ligne k + 3 du fichier
        const cellules = lignes[n].slice(0, -1).split(';');
        const actuelle = cellules[jour].trim();
        if (action === 'ajouter' && actuelle !== 'vide') occupes.push({ k, contenu: actuelle });
        if (action === 'supprimer' && actuelle === 'vide') dejaVides++;
        cellules[jour] = action === 'ajouter' ? texte : 'vide';
        lignes[n] = cellules.join(';') + ';';
    }
    const contenu = lignes.join('\r\n');
    const quand = `le ${JOURS[jour]} de ${heure(debut)} a ${heure(fin)}`;

    if (action === 'supprimer') {
        if (dejaVides === fin - debut) {
            throw new Error(`Aucune intervention a supprimer : ${quand} est deja vide dans ${path.basename(chemin)}.`);
        }
        return { chemin, contenu, resume: `Intervention supprimee ${quand} dans ${path.basename(chemin)}.`, avertissements: [] };
    }

    // 3. Ajout : les cellules visées doivent valoir "vide"
    if (occupes.length > 0) {
        const refus = [];
        for (const contenuOccupe of new Set(occupes.map(o => o.contenu))) {
            const ks = occupes.filter(o => o.contenu === contenuOccupe).map(o => o.k);
            for (const [a, b] of suites(ks)) {
                refus.push(`[REFUS] Impossible d'ajouter l'intervention : le creneau contient deja "${contenuOccupe}"\n`
                    + `        le ${JOURS[jour]} de ${heure(a)} a ${heure(b + 1)} `
                    + `(fichier ${path.basename(chemin)}, ${libelleLignes(a, b)}).`);
            }
        }
        return { refus, avertissements: [] };
    }

    // 3. Ajout : simulation en mémoire puis vérification des conflits (SPEC_4)
    const simule = lirePlanning(chemin, contenu).planning;
    const cheminAbsolu = path.resolve(chemin);
    let autres = [];
    let rejets = [];
    if (fs.existsSync(dossier)) {
        const charge = chargerDossier(dossier);
        autres = charge.plannings.filter(p => p.chemin !== cheminAbsolu);
        rejets = charge.rejets.filter(r => r.debut !== undefined && r.debut <= cible.fin && cible.debut <= r.fin);
    }
    const avant = [{ ...cible, chemin: cheminAbsolu }, ...autres];
    const apres = [{ ...simule, chemin: cheminAbsolu }, ...autres];

    const avertissements = rejets.map(r => `${r.fichier} est invalide (${r.erreur}) et n'est pas pris en compte.`);
    const verification = `Verification des plannings pour ${libelleSemaines(cible.debut, cible.fin)}...`;

    const nouveaux = [];
    const aCompleter = new Set();
    for (let s = cible.debut; s <= cible.fin; s++) {
        const existants = new Set(analyserSemaine(avant, s).conflits.map(c => JSON.stringify(c)));
        for (const c of analyserSemaine(apres, s).conflits) {
            if (existants.has(JSON.stringify(c))) continue;

            // Incohérence avec une case vide de l'autre vue : l'autre planning
            // n'a pas encore reçu l'intervention. Un refus bloquerait tout ajout,
            // chaque vue attendant l'autre. L'ajout est donc accepté et le
            // fichier à compléter est signalé.
            if (c.type === 'INCOHERENCE') {
                const autre = cible.type === 'Dom' ? c.intervenant : c.domicile;
                if (autre.cellule === 'vide') {
                    aCompleter.add(autre.fichier);
                    continue;
                }
            }

            const raisons = raisonsDuRefus(c, cible);
            if (raisons.length === 0) {
                raisons.push({ raison: formaterConflit(c, s).replace(/\n\s*/, ' '), fichier: cible.fichier });
            }
            raisons.forEach(r => nouveaux.push({ ...r, k: c.k, semaine: s }));
        }
    }

    if (nouveaux.length > 0) {
        return { refus: formaterRefus(nouveaux, jour, [cible.debut, cible.fin]), verification, avertissements };
    }
    for (const fichier of aCompleter) {
        avertissements.push(`${fichier} ne prevoit pas encore cette intervention : ajoutez-la aussi `
            + 'dans ce planning pour que les deux vues concordent.');
    }
    return {
        chemin,
        contenu,
        resume: `Intervention "${texte}" ajoutee ${quand} dans ${path.basename(chemin)}.`,
        verification,
        avertissements
    };
}

// Écrit d'abord dans un fichier temporaire puis le renomme : en cas
// d'erreur, le fichier de destination n'est jamais à moitié écrit.
function enregistrer(sortie, contenu) {
    const temporaire = `${sortie}.${process.pid}.tmp`;
    try {
        fs.writeFileSync(temporaire, contenu, 'utf8');
        fs.renameSync(temporaire, sortie);
    } finally {
        if (fs.existsSync(temporaire)) fs.unlinkSync(temporaire);
    }
}

module.exports = {
    celluleConforme,
    indiceHoraire,
    trouverFichier,
    preparerModification,
    enregistrer
};
