const fs = require('fs');
const path = require('path');

const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

function indiceVersHeure(k) {
	const minutes = k * 30;
	const h = String(Math.floor(minutes / 60)).padStart(2, '0');
	const m = String(minutes % 60).padStart(2, '0');
	return `${h}h${m}`;
}

function heureVersIndice(texte) {
	const trouve = /^(\d{2})[:h](\d{2})$/i.exec(texte.trim());
	if (!trouve) {
		return -1;
	}
	const h = Number(trouve[1]);
	const m = Number(trouve[2]);
	if (h < 0 || h > 24 || (m !== 0 && m !== 30)) {
		return -1;
	}
	if (h === 24 && m !== 0) {
		return -1;
	}
	if (m === 30) {
		return h * 2 + 1;
	} else {
		return h * 2;
	}
}

function analyserNomFichier(nomFichier) {
	const base = nomFichier.replace(/\.pla$/i, '');
	const parties = base.split('_');
	let type = parties.find(p => p === 'Dom' || p === 'Int');
	if (!type) {
		type = null;
	}

	const debut = Number(parties[0].replace(/^S/i, ''));
	let fin;
	if (!isNaN(Number(parties[1]))) {
		fin = Number(parties[1]);
	} else {
		fin = debut;
	}

	return { type, plageSemaines: [debut, fin] };
}

function listerFichiersPla(chemin) {
	if (!fs.existsSync(chemin)) {
		return [];
	}
	const info = fs.statSync(chemin);

	if (info.isFile()) {
		if (chemin.endsWith('.pla')) {
			return [chemin];
		} else {
			return [];
		}
	}

	let resultats = [];
	const entrees = fs.readdirSync(chemin, { withFileTypes: true });
	for (const entree of entrees) {
		const fichier = path.join(chemin, entree.name);
		if (entree.isDirectory()) {
			resultats = resultats.concat(listerFichiersPla(fichier));
		} else if (entree.isFile() && entree.name.endsWith('.pla')) {
			resultats.push(fichier);
		}
	}
	return resultats;
}

function regrouperCreneaux(grille, jour) {
	const interventions = [];
	let courant = null;

	for (let k = 0; k < 48; k++) {
		const cellule = grille[k][jour];
		if (!cellule) {
			if (courant) {
				interventions.push(courant);
				courant = null;
			}
			continue;
		}

		const cle = JSON.stringify(cellule);
		if (courant && courant.cle === cle) {
			courant.kFin = k + 1;
			courant.nbCreneaux++;
		} else {
			if (courant) {
				interventions.push(courant);
			}
			courant = {
				cle: cle,
				cellule: cellule,
				kDebut: k,
				kFin: k + 1,
				nbCreneaux: 1
			};
		}
	}
	if (courant) {
		interventions.push(courant);
	}

	return interventions;
}

function regrouperDisponibilites(grilles, jour, min, max) {
	const plages = [];
	let debut = null;

	for (let k = min; k < max; k++) {
		let libre = true;
		for (const g of grilles) {
			if (g[k][jour] !== null) {
				libre = false;
				break;
			}
		}

		if (libre) {
			if (debut === null) {
				debut = k;
			}
		} else {
			if (debut !== null) {
				plages.push({ kDebut: debut, kFin: k });
				debut = null;
			}
		}
	}

	if (debut !== null) {
		plages.push({ kDebut: debut, kFin: max });
	}

	return plages;
}

// Texte de la cellule tel qu'il est écrit dans le fichier ("Repas(Sodoxa)",
// "Ambulance (Ambi2000)"), reconstruit seulement s'il n'est pas connu.
function formaterCellule(cellule, type) {
	if (cellule.texte !== undefined) {
		return cellule.texte;
	}
	if (type === 'Dom') {
		return `${cellule.service} (${cellule.prestataire})`;
	} else if (cellule.indisponible) {
		return 'Indisponible';
	} else {
		return `${cellule.beneficiaire} (${cellule.adresse})`;
	}
}

module.exports = {
	JOURS,
	indiceVersHeure,
	heureVersIndice,
	analyserNomFichier,
	listerFichiersPla,
	regrouperCreneaux,
	regrouperDisponibilites,
	formaterCellule
};