// SPEC_4 : détecter les conflits entre plannings (cahier des charges, section 5.5)
//
// Pour chaque semaine analysée, les grilles des domiciles et des intervenants
// qui la couvrent sont comparées créneau par créneau :
//   1. ubiquité : un même intervenant apparaît au même jour et au même créneau
//      dans deux domiciles différents ;
//   2. double affectation : deux plannings d'intervenants différents prévoient
//      une intervention chez le même bénéficiaire au même jour et au même créneau ;
//   3. incohérence entre vues : l'intervenant I est noté chez le domicile D sur
//      un créneau dans l'un des deux fichiers, mais pas dans l'autre.
//
// Le module ne produit aucun affichage : il renvoie des données, mises en
// forme par la CLI, afin de pouvoir être réutilisé ailleurs (SPEC_NF_1).

const fs = require('fs');
const path = require('path');
const PlaParser = require('./PlaParser.js');

const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const NB_CRENEAUX = 48;
const SEMAINE_MAX = 53; // années de 53 semaines ISO, comme 2026

// S20_Dom_Alberti.pla, S1_19_Int_Gros.pla, S21_52_Int_Gross.pla (section 5.1)
const NOM_FICHIER = /^S(\d{1,2})(?:_(\d{1,2}))?_(Dom|Int)_(.+)\.pla$/;

// Clé de comparaison d'un nom : "Mme. Val" et "Mme Val" désignent la même personne.
function cle(nom) {
    return nom.normalize('NFC').replace(/\s+/g, ' ').trim().replace(/^Mme\./, 'Mme').toLowerCase();
}

// Indice de créneau k (0 à 47) vers "06h30" ; k = 48 donne "00h00".
function heure(k) {
    const h = Math.floor(k / 2) % 24;
    return `${String(h).padStart(2, '0')}h${k % 2 ? '30' : '00'}`;
}

// Texte d'une cellule, tel qu'il est écrit dans le fichier.
function texteCellule(cellule) {
    if (!cellule) return 'vide';
    if (cellule.texte) return cellule.texte;
    if (cellule.indisponible) return 'Indisponible';
    if (cellule.prestataire) return `${cellule.service} (${cellule.prestataire})`;
    return `${cellule.beneficiaire} (${cellule.adresse})`;
}

// ["A", "B", "C"] donne "A, B et C".
function enumerer(elements) {
    if (elements.length <= 1) return elements.join('');
    return elements.slice(0, -1).join(', ') + ' et ' + elements[elements.length - 1];
}

// ---------------------------------------------------------------------
// Chargement (s'appuie sur le parseur de SPEC_1)
// ---------------------------------------------------------------------

// Renvoie { planning } si le fichier est valide, sinon { erreur }. En cas
// d'erreur, la plage de semaines, le type et le nom sont ajoutés lorsque le
// nom du fichier permet de les lire.
function lirePlanning(nomFichier, contenu) {
    const m = path.basename(nomFichier).match(NOM_FICHIER);
    if (!m) {
        return { erreur: 'nom de fichier non conforme (attendu S<n>_Dom_<Nom>.pla, S<a>_<b>_Int_<Nom>.pla...)' };
    }
    const debut = Number(m[1]);
    const fin = m[2] ? Number(m[2]) : debut;
    if (debut < 1 || fin > SEMAINE_MAX || debut > fin) {
        return { erreur: `plage de semaines invalide (${debut} a ${fin})` };
    }
    if (contenu.includes('\uFFFD')) {
        return { erreur: 'encodage UTF-8 invalide (PLA-08)', debut, fin, type: m[3], nomFichier: m[4] };
    }

    const type = m[3];
    const parser = new PlaParser(type);
    parser.silent = true;
    parser.parse(contenu.replace(/^\uFEFF/, ''));
    if (parser.errorCount > 0 || parser.grid.length !== NB_CRENEAUX) {
        return { erreur: parser.errors[0] || 'grille incomplete', debut, fin, type: m[3], nomFichier: m[4] };
    }

    const h = parser.header;
    const nom = type === 'Dom' ? `${h.civilite} ${h.nom}` : `${h.initiale} ${h.nom}`;
    return {
        planning: {
            fichier: path.basename(nomFichier),
            type,
            debut,
            fin,
            nom,
            cle: cle(nom),
            grille: parser.grid // grille[k][jour]
        }
    };
}

// Fichiers .pla d'un dossier et de ses sous-dossiers, triés par chemin.
function listerFichiersPla(chemin) {
    if (fs.statSync(chemin).isFile()) {
        return chemin.endsWith('.pla') ? [chemin] : [];
    }
    let fichiers = [];
    for (const entree of fs.readdirSync(chemin, { withFileTypes: true })) {
        const complet = path.join(chemin, entree.name);
        if (entree.isDirectory()) fichiers = fichiers.concat(listerFichiersPla(complet));
        else if (entree.name.endsWith('.pla')) fichiers.push(complet);
    }
    return fichiers.sort();
}

// Charge les fichiers .pla d'un dossier (sous-dossiers compris).
// Les fichiers invalides sont rangés dans `rejets`, sans être modifiés.
function chargerDossier(chemin) {
    if (!fs.existsSync(chemin)) {
        throw new Error(`Chemin introuvable : ${chemin}`);
    }
    const fichiers = listerFichiersPla(chemin);
    if (fichiers.length === 0) {
        throw new Error(`Aucun fichier .pla dans ${chemin}`);
    }

    const plannings = [];
    const rejets = [];
    for (const complet of fichiers) {
        const resultat = lirePlanning(complet, fs.readFileSync(complet, 'utf8'));
        if (resultat.planning) {
            plannings.push({ ...resultat.planning, chemin: path.resolve(complet) });
        } else {
            rejets.push({ fichier: path.basename(complet), ...resultat });
        }
    }
    return { plannings, rejets };
}

// ---------------------------------------------------------------------
// Analyse d'une semaine
// ---------------------------------------------------------------------

// Renvoie { semaine, fichiers, avertissements, conflits }. Les fichiers
// rejetés qui couvrent la semaine sont signalés dans les avertissements.
function analyserSemaine(plannings, semaine, rejets = []) {
    const avertissements = [];

    for (const r of rejets) {
        if (r.debut !== undefined && r.debut <= semaine && semaine <= r.fin) {
            avertissements.push(`${r.fichier} est invalide (${r.erreur}) et n'est pas pris en compte pour la semaine ${semaine}.`);
        }
    }

    // Un seul modèle par personne et par vue pour une semaine donnée : en cas
    // de chevauchement, le premier fichier dans l'ordre des chemins est retenu.
    const retenus = new Map();
    for (const p of plannings) {
        if (semaine < p.debut || semaine > p.fin) continue;
        const id = `${p.type}|${p.cle}`;
        if (retenus.has(id)) {
            avertissements.push(`${retenus.get(id).fichier} et ${p.fichier} couvrent tous les deux la semaine ${semaine} pour ${p.nom} : seul ${retenus.get(id).fichier} est pris en compte.`);
        } else {
            retenus.set(id, p);
        }
    }

    const choisis = [...retenus.values()];
    const resultat = {
        semaine,
        fichiers: choisis.map(p => p.fichier),
        avertissements,
        conflits: []
    };
    if (choisis.length < 2) return resultat; // précondition : au moins deux fichiers

    const doms = choisis.filter(p => p.type === 'Dom');
    const ints = choisis.filter(p => p.type === 'Int');

    for (let jour = 0; jour < 7; jour++) {
        for (let k = 0; k < NB_CRENEAUX; k++) {

            // 1. Conflit d'ubiquité (intervenant)
            const domicilesParIntervenant = new Map();
            for (const d of doms) {
                const c = d.grille[k][jour];
                if (!c || !c.prestataire) continue;
                const id = cle(c.prestataire);
                if (!domicilesParIntervenant.has(id)) {
                    domicilesParIntervenant.set(id, { intervenant: c.prestataire.trim(), domiciles: [] });
                }
                domicilesParIntervenant.get(id).domiciles.push(d);
            }
            for (const { intervenant, domiciles } of domicilesParIntervenant.values()) {
                if (domiciles.length < 2) continue;
                resultat.conflits.push({
                    type: 'UBIQUITE', jour, k, intervenant,
                    domiciles: domiciles.map(d => ({ nom: d.nom, fichier: d.fichier }))
                });
            }

            // 2. Conflit de double affectation (domicile)
            const intervenantsParBeneficiaire = new Map();
            for (const i of ints) {
                const c = i.grille[k][jour];
                if (!c || !c.beneficiaire) continue;
                const id = cle(c.beneficiaire);
                if (!intervenantsParBeneficiaire.has(id)) {
                    intervenantsParBeneficiaire.set(id, { beneficiaire: c.beneficiaire, intervenants: [] });
                }
                intervenantsParBeneficiaire.get(id).intervenants.push(i);
            }
            for (const { beneficiaire, intervenants } of intervenantsParBeneficiaire.values()) {
                if (intervenants.length < 2) continue;
                resultat.conflits.push({
                    type: 'DOUBLE_AFFECTATION', jour, k, beneficiaire,
                    intervenants: intervenants.map(i => ({ nom: i.nom, fichier: i.fichier }))
                });
            }

            // 3. Incohérence entre vues
            for (const d of doms) {
                for (const i of ints) {
                    const cd = d.grille[k][jour];
                    const ci = i.grille[k][jour];
                    const iChezDSelonD = !!(cd && cd.prestataire && cle(cd.prestataire) === i.cle);
                    const iChezDSelonI = !!(ci && ci.beneficiaire && cle(ci.beneficiaire) === d.cle);
                    if (iChezDSelonD === iChezDSelonI) continue;
                    resultat.conflits.push({
                        type: 'INCOHERENCE', jour, k,
                        domicile: { nom: d.nom, fichier: d.fichier, cellule: texteCellule(cd) },
                        intervenant: { nom: i.nom, fichier: i.fichier, cellule: texteCellule(ci) }
                    });
                }
            }
        }
    }
    return resultat;
}

// ---------------------------------------------------------------------
// Affichage d'un conflit (type, semaine, jour, créneau, fichiers, ligne)
// ---------------------------------------------------------------------

const LIBELLES = {
    UBIQUITE: 'UBIQUITE',
    DOUBLE_AFFECTATION: 'DOUBLE AFFECTATION',
    INCOHERENCE: 'INCOHERENCE ENTRE VUES'
};

function formaterConflit(c, semaine) {
    // Les lignes 3 à 50 du fichier correspondent aux créneaux k = 0 à 47.
    const titre = `[CONFLIT - ${LIBELLES[c.type]}] Semaine ${semaine}, ${JOURS[c.jour]} `
        + `${heure(c.k)}-${heure(c.k + 1)} (ligne ${c.k + 3}) :`;

    let detail;
    if (c.type === 'UBIQUITE') {
        const chez = c.domiciles.map(d => `${d.nom} (${d.fichier})`);
        detail = `${c.intervenant} est prevue simultanement chez ${enumerer(chez)}.`;
    } else if (c.type === 'DOUBLE_AFFECTATION') {
        const qui = c.intervenants.map(i => `${i.nom} (${i.fichier})`);
        detail = `${enumerer(qui)} sont prevus simultanement chez ${c.beneficiaire}.`;
    } else {
        detail = `${c.domicile.fichier} indique "${c.domicile.cellule}" `
            + `mais ${c.intervenant.fichier} indique "${c.intervenant.cellule}".`;
    }
    return `${titre}\n  ${detail}`;
}

module.exports = {
    JOURS,
    SEMAINE_MAX,
    NB_CRENEAUX,
    cle,
    heure,
    listerFichiersPla,
    lirePlanning,
    chargerDossier,
    analyserSemaine,
    formaterConflit
};
