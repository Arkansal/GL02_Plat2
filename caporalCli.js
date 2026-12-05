const fs = require('fs');
const path = require('path');
const colors = require('colors');
const PlaParser = require('./PlaParser.js');
const IcsParser = require('./IcsParser.js');
const cli = require("@caporal/core").default;
const {
	JOURS,
	indexToHeure,
	heureToIndex,
	analyserNomFichier,
	listerFichiersPla,
	regrouperCreneaux,
	regrouperDisponibilites,
	formaterCellule
} = require('./methodeCli.js');

cli.version('0.07')
	.command('verifier', 'Charger et valider des fichiers de planning PlanInfo')
	.argument('<chemin>', 'Le fichier .pla ou le dossier à vérifier avec le PlaParser')
	.option('-t, --show-tokenize', 'Afficher le découpage en lignes', { validator: cli.BOOLEAN, default: false })
	.option('-s, --show-symbols', 'Afficher les lignes lues', { validator: cli.BOOLEAN, default: false })
	.action(({ args, options, logger }) => {
		if (!fs.existsSync(args.chemin)) {
			return logger.error(`[ERREUR] Chemin introuvable : ${args.chemin}`.red);
		}

		const fichiers = listerFichiersPla(args.chemin);
		if (fichiers.length === 0) {
			return logger.error(`[ERREUR] Aucun fichier .pla trouvé dans : ${args.chemin}`.red);
		}

		logger.info(`Analyse de ${fichiers.length} fichier(s) dans ${args.chemin} :`);
		let valides = 0;
		let invalides = 0;

		for (const filePath of fichiers) {
			const fileName = path.basename(filePath);
			const { type, weekRange } = analyserNomFichier(fileName);

			if (!type) {
				logger.info(`[ERREUR] ${filePath} : Impossible de déterminer le type (Dom ou Int)`.red);
				invalides++;
				continue;
			}

			const data = fs.readFileSync(filePath, 'utf8');
			const analyzer = new PlaParser(type, options.showTokenize, options.showSymbols);
			analyzer.parse(data);

			let labelSemaines;
			if (weekRange[0] === weekRange[1]) {
				labelSemaines = `semaine ${weekRange[0]}`;
			} else {
				labelSemaines = `semaines ${weekRange[0]} à ${weekRange[1]}`;
			}

			if (analyzer.errorCount === 0) {
				let role;
				if (type === 'Dom') {
					role = `Domicile : ${analyzer.header.civilite} ${analyzer.header.nom}`;
				} else {
					role = `Intervenant : ${analyzer.header.initiale} ${analyzer.header.nom}`;
				}
				logger.info(`[OK]     ${filePath} (${role}, ${labelSemaines})`.green);
				valides++;
			} else {
				logger.info(`[ERREUR] ${filePath} (${analyzer.errorCount} erreur(s))`.red);
				invalides++;
			}
		}

		logger.info(`Bilan : ${valides} fichier(s) valide(s), ${invalides} fichier(s) en erreur.`);
	})

	.command('afficher', 'Consulter le planning hebdomadaire d’un domicile ou d’un intervenant')
	.argument('<name>', 'Nom du bénéficiaire ou de l\'intervenant demandé')
	.option('--semaine <n>', 'Numéro de la semaine demandée (1 à 53)', { validator: cli.NUMBER, required: true })
	.option('--jour <jour>', 'Filtre optionnel sur un jour spécifique (lundi..dimanche)', { validator: cli.STRING })
	.option('--dossier <chemin>', 'Dossier contenant les fichiers .pla', { validator: cli.STRING, default: '.' })
	.action(({ args, options, logger }) => {
		const semaine = options.semaine;
		if (semaine < 1 || semaine > 53) {
			return logger.error(`[ERREUR] Numéro de semaine invalide (${semaine}). Doit être entre 1 et 53.`.red);
		}

		let filtreJour = null;
		if (options.jour) {
			filtreJour = options.jour.toLowerCase();
			if (!JOURS.includes(filtreJour)) {
				return logger.error(`[ERREUR] Jour invalide : "${options.jour}". Valeurs attendues : ${JOURS.join(', ')}`.red);
			}
		}

		const fichiers = listerFichiersPla(options.dossier);
		const recherche = args.name.toLowerCase();
		let planningTrouve = null;

		for (const filePath of fichiers) {
			const fileName = path.basename(filePath);
			const { type, weekRange } = analyserNomFichier(fileName);
			if (!type) {
				continue;
			}

			if (semaine < weekRange[0] || semaine > weekRange[1]) {
				continue;
			}

			const data = fs.readFileSync(filePath, 'utf8');
			const analyzer = new PlaParser(type, false, false);
			analyzer.parse(data);

			if (analyzer.errorCount === 0 && analyzer.header.nom.toLowerCase().includes(recherche)) {
				planningTrouve = { fileName, type, header: analyzer.header, grid: analyzer.grid };
				break;
			}
		}

		if (!planningTrouve) {
			return logger.error(`[ERREUR] Aucun planning valide trouvé pour "${args.name}" sur la semaine ${semaine}.`.red);
		}

		const { fileName, type, header, grid } = planningTrouve;
		let titre;
		if (type === 'Dom') {
			titre = `Planning de ${header.civilite} ${header.nom} (${header.adresse})`;
		} else {
			titre = `Planning de ${header.initiale} ${header.nom} (${header.metier})`;
		}
		logger.info(`${titre} — Semaine ${semaine} (${fileName})`.cyan);

		let totalInterventions = 0;
		let totalCreneaux = 0;

		JOURS.forEach((jour, idx) => {
			if (filtreJour && jour !== filtreJour) {
				return;
			}

			const interventions = regrouperCreneaux(grid, idx);
			totalInterventions += interventions.length;

			let texteJour;
			if (interventions.length === 0) {
				texteJour = 'Aucune intervention';
			} else {
				texteJour = interventions.map(inter => {
					totalCreneaux += inter.nbCreneaux;
					return `${indexToHeure(inter.kDebut)}-${indexToHeure(inter.kFin)} ${formaterCellule(inter.cell, type)}`;
				}).join(' | ');
			}

			const jourCap = jour.charAt(0).toUpperCase() + jour.slice(1);
			logger.info(`${jourCap.padEnd(9)} : ${texteJour}`);
		});

		const heures = Math.floor((totalCreneaux * 30) / 60);
		const minutes = String((totalCreneaux * 30) % 60).padStart(2, '0');
		logger.info(`Total : ${totalInterventions} intervention(s) (${totalCreneaux} créneaux de 30 min, soit ${heures}h${minutes}).`.green);
	})

	.command('disponibilites', 'Rechercher des interventions et trouver des créneaux libres communs')
	.argument('[personnes...]', 'Noms des personnes à comparer')
	.option('--semaine <n>', 'Numéro de la semaine demandée (1 à 53)', { validator: cli.NUMBER, required: true })
	.option('--jour <jour>', 'Jour de la semaine (lundi..dimanche)', { validator: cli.STRING })
	.option('--de <heure>', 'Heure de début de la plage (ex: 07:00)', { validator: cli.STRING })
	.option('-a, --fin <heure>', 'Heure de fin de la plage (ex: 19:00)', { validator: cli.STRING })
	.option('--recherche <texte>', 'Critère de recherche d\'interventions (nom ou service)', { validator: cli.STRING })
	.option('--dossier <chemin>', 'Dossier contenant les fichiers .pla', { validator: cli.STRING, default: '.' })
	.action(({ args, options, logger }) => {
		const semaine = options.semaine;
		if (semaine < 1 || semaine > 53) {
			return logger.error(`[ERREUR] Numéro de semaine invalide (${semaine}). Doit être entre 1 et 53.`.red);
		}

		let filtreJour = null;
		if (options.jour) {
			filtreJour = options.jour.toLowerCase();
			if (!JOURS.includes(filtreJour)) {
				return logger.error(`[ERREUR] Jour invalide : "${options.jour}". Valeurs attendues : ${JOURS.join(', ')}`.red);
			}
		}

		let kDebutPlage = 0;
		let kFinPlage = 48;

		if (options.de) {
			kDebutPlage = heureToIndex(options.de);
			if (kDebutPlage === -1) {
				return logger.error(`[ERREUR] Heure de début invalide ("${options.de}"). Format attendu HH:MM multiple de 30 minutes.`.red);
			}
		}

		if (options.fin) {
			kFinPlage = heureToIndex(options.fin);
			if (kFinPlage === -1) {
				return logger.error(`[ERREUR] Heure de fin invalide ("${options.fin}"). Format attendu HH:MM multiple de 30 minutes.`.red);
			}
		}

		if (kDebutPlage >= kFinPlage) {
			return logger.error(`[ERREUR] L'heure de début doit être strictement antérieure à l'heure de fin.`.red);
		}

		const fichiers = listerFichiersPla(options.dossier);
		const planningsSemaine = [];

		for (const filePath of fichiers) {
			const fileName = path.basename(filePath);
			const { type, weekRange } = analyserNomFichier(fileName);
			if (!type) {
				continue;
			}
			if (semaine < weekRange[0] || semaine > weekRange[1]) {
				continue;
			}

			const data = fs.readFileSync(filePath, 'utf8');
			const analyzer = new PlaParser(type, false, false);
			analyzer.parse(data);

			if (analyzer.errorCount === 0) {
				let nomComplet;
				if (type === 'Dom') {
					nomComplet = `${analyzer.header.civilite} ${analyzer.header.nom}`;
				} else {
					nomComplet = `${analyzer.header.initiale} ${analyzer.header.nom}`;
				}
				planningsSemaine.push({
					fileName,
					type,
					header: analyzer.header,
					nomComplet,
					grid: analyzer.grid
				});
			}
		}

		if (options.recherche) {
			const motCle = options.recherche.toLowerCase();
			let nbTrouves = 0;

			for (const p of planningsSemaine) {
				if (args.personnes && args.personnes.length > 0) {
					const correspondpersonne = args.personnes.some(e => p.nomComplet.toLowerCase().includes(e.toLowerCase()));
					if (!correspondpersonne) {
						continue;
					}
				}

				JOURS.forEach((jour, idx) => {
					if (filtreJour && jour !== filtreJour) {
						return;
					}

					const interventions = regrouperCreneaux(p.grid, idx);
					for (const inter of interventions) {
						if (inter.kFin <= kDebutPlage || inter.kDebut >= kFinPlage) {
							continue;
						}
						const texteCell = formaterCellule(inter.cell, p.type);
						if (texteCell.toLowerCase().includes(motCle) || p.nomComplet.toLowerCase().includes(motCle)) {
							logger.info(`- [${p.type}] ${p.nomComplet} | ${jour} ${indexToHeure(inter.kDebut)} a ${indexToHeure(inter.kFin)} : ${texteCell}`);
							nbTrouves++;
						}
					}
				});
			}

			if (nbTrouves === 0) {
				logger.info('Aucun créneau correspondant');
			}
			return;
		}

		if (!args.personnes || args.personnes.length === 0) {
			return logger.error('[ERREUR] Paramètre manquant : veuillez indiquer les entités à comparer ou --recherche.'.red);
		}

		const planningsCibles = [];
		for (const personne of args.personnes) {
			const recherche = personne.toLowerCase();
			const trouve = planningsSemaine.find(p => p.nomComplet.toLowerCase().includes(recherche));
			if (!trouve) {
				return logger.error(`[ERREUR] Aucun planning trouvé pour "${personne}" sur la semaine ${semaine}.`.red);
			}
			planningsCibles.push(trouve);
		}

		const nomsAffiches = planningsCibles.map(p => p.nomComplet).join(' et ');
		let infoContexte = `Semaine ${semaine}`;
		if (filtreJour) {
			infoContexte += `, ${filtreJour}`;
		}
		if (options.de || options.fin) {
			infoContexte += `, ${indexToHeure(kDebutPlage)}-${indexToHeure(kFinPlage)}`;
		}

		logger.info(`Creneaux libres communs entre ${nomsAffiches} (${infoContexte}) :`);

		const grilles = planningsCibles.map(p => p.grid);
		let totalPlages = 0;

		JOURS.forEach((jour, idx) => {
			if (filtreJour && jour !== filtreJour) {
				return;
			}

			const plages = regrouperDisponibilites(grilles, idx, kDebutPlage, kFinPlage);
			for (const pl of plages) {
				totalPlages++;
				const nbCreneaux = pl.kFin - pl.kDebut;
				let labelCreneau;
				if (nbCreneaux > 1) {
					labelCreneau = `${nbCreneaux} creneaux`;
				} else {
					labelCreneau = `1 creneau`;
				}

				if (filtreJour) {
					logger.info(`- ${indexToHeure(pl.kDebut)} a ${indexToHeure(pl.kFin)} (${labelCreneau})`);
				} else {
					logger.info(`- ${jour} : ${indexToHeure(pl.kDebut)} a ${indexToHeure(pl.kFin)} (${labelCreneau})`);
				}
			}
		});

		if (totalPlages === 0) {
			logger.info('Aucun créneau correspondant');
		}
	});

const argvNormalise = process.argv.slice(2).map(arg => {
	if (arg === '--a') {
		return '-a';
	}
	return arg;
});
cli.run(argvNormalise);