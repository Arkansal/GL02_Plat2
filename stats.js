// SPEC_8 : générer les visualisations du rapport d'activité (cahier, section 5.9)
//
// Deux graphiques en barres pour un domicile, produits avec Vega-Lite :
//   1. interventions-semaine : nombre d'interventions pour chaque semaine ISO
//      de l'année ; une semaine qu'aucun modèle ne couvre est marquée
//      « non couverte » au lieu d'une barre à 0 ;
//   2. intervenants-jour : nombre d'intervenants distincts chaque jour d'une
//      semaine donnée (les prestataires notés entre parenthèses).

const fs = require('fs');
const { JOURS, NB_CRENEAUX, cle } = require('./conflits.js');

const JOURS_COURTS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const COULEUR_BARRES = '#9e9e9e';

// Nombre de semaines ISO 8601 d'une année (52 ou 53). La semaine du
// 28 décembre est toujours la dernière de l'année.
function nombreSemainesISO(annee) {
    const d = new Date(Date.UTC(annee, 11, 28));
    const decalage = (d.getUTCDay() + 6) % 7; // lundi = 0
    d.setUTCDate(d.getUTCDate() - decalage + 3); // jeudi de cette semaine
    const premierJanvier = Date.UTC(d.getUTCFullYear(), 0, 1);
    return 1 + Math.floor((d - premierJanvier) / (7 * 86400000));
}

// "M. Alberti", "Alberti" et "alberti" désignent le même domicile.
function cleSansCivilite(nom) {
    return cle(nom).replace(/^(m\.|mme) /, '');
}

// Fichiers valides du domicile demandé. Un fichier invalide de ce domicile
// bloque le calcul (précondition : fichiers chargés et valides, SPEC_1).
function fichiersDuDomicile(nom, plannings, rejets) {
    const recherche = cleSansCivilite(nom);

    const invalide = rejets.find(r => r.type === 'Dom' && cle(r.nomFichier) === recherche);
    if (invalide) {
        throw new Error(`${invalide.fichier} est invalide (${invalide.erreur}) : corrigez-le avant de generer les graphiques.`);
    }

    const domiciles = plannings.filter(p => p.type === 'Dom');
    const fichiers = domiciles.filter(p => cleSansCivilite(p.nom) === recherche);
    if (fichiers.length === 0) {
        const disponibles = [...new Set(domiciles.map(p => p.nom))].join(', ') || 'aucun';
        throw new Error(`Domicile introuvable : "${nom}". Domiciles disponibles : ${disponibles}.`);
    }
    return fichiers;
}

// Modèle qui couvre la semaine (S1_19, S20, S21_52...), ou undefined.
function modeleDeLaSemaine(fichiers, semaine) {
    return fichiers.find(p => p.debut <= semaine && semaine <= p.fin);
}

// Une intervention = une suite de créneaux consécutifs identiques d'une même journée.
function compterInterventions(planning) {
    let total = 0;
    for (let jour = 0; jour < 7; jour++) {
        for (let k = 0; k < NB_CRENEAUX; k++) {
            const cellule = planning.grille[k][jour];
            const precedente = k > 0 ? planning.grille[k - 1][jour] : null;
            if (cellule && (!precedente || precedente.texte !== cellule.texte)) total++;
        }
    }
    return total;
}

// 1. Nombre d'interventions par semaine ; null pour une semaine non couverte.
function interventionsParSemaine(fichiers, annee) {
    const resultat = [];
    for (let semaine = 1; semaine <= nombreSemainesISO(annee); semaine++) {
        const modele = modeleDeLaSemaine(fichiers, semaine);
        resultat.push({ semaine, interventions: modele ? compterInterventions(modele) : null });
    }
    return resultat;
}

// 2. Nombre d'intervenants distincts pour chaque jour, du lundi au dimanche.
function intervenantsParJour(modele) {
    return JOURS.map((_, jour) => {
        const distincts = new Set();
        for (let k = 0; k < NB_CRENEAUX; k++) {
            const cellule = modele.grille[k][jour];
            if (cellule && cellule.prestataire) distincts.add(cle(cellule.prestataire));
        }
        return distincts.size;
    });
}

// ---------------------------------------------------------------------
// Spécifications Vega-Lite
// ---------------------------------------------------------------------

function graphiqueInterventionsSemaine(nom, annee, valeurs) {
    const derniere = valeurs.length;
    return {
        $schema: 'https://vega.github.io/schema/vega-lite/v6.json',
        title: `Interventions par semaine (${nom}, ${annee})`,
        width: 640,
        height: 240,
        background: 'white',
        data: {
            values: valeurs.map(v => ({
                semaine: v.semaine,
                interventions: v.interventions,
                couverte: v.interventions !== null,
                etiquette: `S${v.semaine} non couverte`
            }))
        },
        encoding: {
            x: {
                field: 'semaine', type: 'ordinal', title: 'Semaine ISO',
                scale: { domain: valeurs.map(v => v.semaine) },
                axis: { labelAngle: 0, values: [1, 10, 20, 30, 40, derniere] }
            }
        },
        layer: [
            {
                transform: [{ filter: 'datum.couverte' }],
                mark: { type: 'bar', color: COULEUR_BARRES },
                encoding: { y: { field: 'interventions', type: 'quantitative', title: "Nombre d'interventions" } }
            },
            {
                // Semaine non couverte : un libellé à la place d'une barre à 0.
                transform: [{ filter: '!datum.couverte' }],
                mark: { type: 'text', angle: 270, align: 'left', baseline: 'middle', fontSize: 10, dx: 4 },
                encoding: { y: { datum: 0 }, text: { field: 'etiquette' } }
            }
        ]
    };
}

function graphiqueIntervenantsJour(nom, semaine, valeurs) {
    return {
        $schema: 'https://vega.github.io/schema/vega-lite/v6.json',
        title: `Intervenants par jour (${nom}, S${semaine})`,
        width: 300,
        height: 220,
        background: 'white',
        data: { values: valeurs.map((n, i) => ({ jour: JOURS_COURTS[i], intervenants: n })) },
        encoding: {
            x: { field: 'jour', type: 'ordinal', sort: null, title: null, axis: { labelAngle: 0 } },
            y: { field: 'intervenants', type: 'quantitative', title: "Nombre d'intervenants", axis: { tickMinStep: 1 } }
        },
        layer: [
            { mark: { type: 'bar', color: COULEUR_BARRES } },
            { mark: { type: 'text', dy: -6 }, encoding: { text: { field: 'intervenants' } } }
        ]
    };
}

// ---------------------------------------------------------------------
// Export de l'image
// ---------------------------------------------------------------------

// vega et vega-lite sont des modules ESM, chargés avec import(). Le PNG
// nécessite le paquet facultatif canvas ; le SVG n'a pas cette dépendance.
async function exporterGraphique(specification, sortie) {
    const vega = await import('vega');
    const vegaLite = await import('vega-lite');
    const vue = new vega.View(vega.parse(vegaLite.compile(specification).spec), { renderer: 'none' });

    try {
        if (sortie.toLowerCase().endsWith('.svg')) {
            fs.writeFileSync(sortie, await vue.toSVG(), 'utf8');
        } else {
            try {
                require.resolve('canvas');
            } catch {
                throw new Error("l'export PNG demande le paquet canvas (npm install canvas) ; utilisez un fichier .svg");
            }
            const canvas = await vue.toCanvas(2);
            fs.writeFileSync(sortie, canvas.toBuffer('image/png'));
        }
    } finally {
        vue.finalize();
    }
}

module.exports = {
    JOURS,
    nombreSemainesISO,
    fichiersDuDomicile,
    modeleDeLaSemaine,
    compterInterventions,
    interventionsParSemaine,
    intervenantsParJour,
    graphiqueInterventionsSemaine,
    graphiqueIntervenantsJour,
    exporterGraphique
};
