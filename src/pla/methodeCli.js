const fs = require('fs');
const path = require('path');

const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

function indexToHeure(k) {
	const totalMin = k * 30;
	const h = String(Math.floor(totalMin / 60)).padStart(2, '0');
	const m = String(totalMin % 60).padStart(2, '0');
	return `${h}h${m}`;
}

function heureToIndex(heureStr) {
	const match = /^(\d{2})[:h](\d{2})$/i.exec(heureStr.trim());
	if (!match) {
		return -1;
	}
	const h = Number(match[1]);
	const m = Number(match[2]);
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

function analyserNomFichier(fileName) {
	const sansExt = fileName.replace(/\.pla$/i, '');
	const parts = sansExt.split('_');
	let type = parts.find(p => p === 'Dom' || p === 'Int');
	if (!type) {
		type = null;
	}

	const startWeek = Number(parts[0].replace(/^S/i, ''));
	let endWeek;
	if (!isNaN(Number(parts[1]))) {
		endWeek = Number(parts[1]);
	} else {
		endWeek = startWeek;
	}

	return { type, weekRange: [startWeek, endWeek] };
}

function listerFichiersPla(chemin) {
	if (!fs.existsSync(chemin)) {
		return [];
	}
	const stats = fs.statSync(chemin);

	if (stats.isFile()) {
		if (chemin.endsWith('.pla')) {
			return [chemin];
		} else {
			return [];
		}
	}

	let resultats = [];
	const entrees = fs.readdirSync(chemin, { withFileTypes: true });
	for (const entree of entrees) {
		const complet = path.join(chemin, entree.name);
		if (entree.isDirectory()) {
			resultats = resultats.concat(listerFichiersPla(complet));
		} else if (entree.isFile() && entree.name.endsWith('.pla')) {
			resultats.push(complet);
		}
	}
	return resultats;
}

function regrouperCreneaux(grid, jourIdx) {
	const interventions = [];
	let courant = null;

	for (let k = 0; k < 48; k++) {
		const cell = grid[k][jourIdx];
		if (!cell) {
			if (courant) {
				interventions.push(courant);
				courant = null;
			}
			continue;
		}

		const cle = JSON.stringify(cell);
		if (courant && courant.cle === cle) {
			courant.kFin = k + 1;
			courant.nbCreneaux++;
		} else {
			if (courant) {
				interventions.push(courant);
			}
			courant = {
				cle: cle,
				cell: cell,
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

function regrouperDisponibilites(grilles, jourIdx, kDebutPlage, kFinPlage) {
	const plagesLibres = [];
	let debutCourant = null;

	for (let k = kDebutPlage; k < kFinPlage; k++) {
		let tousLibres = true;
		for (const g of grilles) {
			if (g[k][jourIdx] !== null) {
				tousLibres = false;
				break;
			}
		}

		if (tousLibres) {
			if (debutCourant === null) {
				debutCourant = k;
			}
		} else {
			if (debutCourant !== null) {
				plagesLibres.push({ kDebut: debutCourant, kFin: k });
				debutCourant = null;
			}
		}
	}

	if (debutCourant !== null) {
		plagesLibres.push({ kDebut: debutCourant, kFin: kFinPlage });
	}

	return plagesLibres;
}

// Texte de la cellule tel qu'il est écrit dans le fichier ("Repas(Sodoxa)",
// "Ambulance (Ambi2000)"), reconstruit seulement s'il n'est pas connu.
function formaterCellule(cell, type) {
	if (cell.texte !== undefined) {
		return cell.texte;
	}
	if (type === 'Dom') {
		return `${cell.service} (${cell.prestataire})`;
	} else if (cell.indisponible) {
		return 'Indisponible';
	} else {
		return `${cell.beneficiaire} (${cell.adresse})`;
	}
}

module.exports = {
	JOURS,
	indexToHeure,
	heureToIndex,
	analyserNomFichier,
	listerFichiersPla,
	regrouperCreneaux,
	regrouperDisponibilites,
	formaterCellule
};