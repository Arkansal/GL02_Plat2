#!/usr/bin/env node
// Point d'entrée : node adom.js <commande> [arguments] [options] (cahier, section 5.1)

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const colors = require('colors');
const PlaParser = require('./PlaParser.js');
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
const conflits = require('./conflits.js');
const modifier = require('./modifier.js');
const IcsExporter = require('./IcsExporter.js');
const IcsImporter = require('./IcsImporter.js');

// Dossier des plannings utilisé quand la commande n'en reçoit pas.
const DOSSIER_PLANNINGS = './data_SujetA';

// Pose une question (o/n) dans le terminal. Toute autre réponse que "o",
// ou l'absence de réponse, vaut "non".
function confirmer(question) {
	return new Promise(resolve => {
		const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
		let reponse = '';
		rl.question(question, r => { reponse = r; rl.close(); });
		rl.on('close', () => resolve(reponse.trim().toLowerCase() === 'o'));
	});
}

// vega et vega-lite ne se chargent plus avec require() (modules ESM) :
// la SPEC_8 devra utiliser `await import('vega')`.

const cli = require('@caporal/core').default;

// "--semaine 20" donne [20, 20], "--semaines 21-52" donne [21, 52].
// Renvoie null si le numéro est invalide.
function lirePlageSemaines(options) {
	let m;
	if (options.semaines !== undefined) {
		m = String(options.semaines).trim().match(/^(\d{1,2})-(\d{1,2})$/);
	} else {
		m = String(options.semaine).trim().match(/^(\d{1,2})()$/);
	}
	if (!m) return null;
	const debut = Number(m[1]);
	const fin = m[2] ? Number(m[2]) : debut;
	if (debut < 1 || fin > conflits.SEMAINE_MAX || debut > fin) return null;
	return [debut, fin];
}

cli.name('adom')
	.version('0.07')

	// SPEC_1 - Charger et valider des fichiers .pla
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

	// SPEC_2 - Consulter le planning hebdomadaire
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

	// SPEC_3 - Rechercher des interventions et trouver des créneaux libres communs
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
	})

	// SPEC_4 - Détecter les conflits entre plannings (section 5.5)
	.command('conflits', 'Detecter les conflits entre plannings de domiciles et d\'intervenants (SPEC_4)')
	.argument('<dossier>', 'Dossier de plannings .pla')
	.option('--semaine <n>', 'Numero de semaine ISO a analyser')
	.option('--semaines <a-b>', 'Plage de semaines a analyser, par exemple 21-52')
	.action(({ args, options }) => {
		if (options.semaine === undefined && options.semaines === undefined) {
			console.error('Erreur : indiquez --semaine <n> ou --semaines <a-b>.'.red);
			process.exitCode = 1;
			return;
		}
		const plage = lirePlageSemaines(options);
		if (!plage) {
			console.error(`Erreur : numero de semaine invalide (attendu entre 1 et ${conflits.SEMAINE_MAX}, par exemple --semaine 20 ou --semaines 21-52).`.red);
			process.exitCode = 1;
			return;
		}

		let charge;
		try {
			charge = conflits.chargerDossier(args.dossier);
		} catch (e) {
			console.error(`Erreur : ${e.message}`.red);
			process.exitCode = 1;
			return;
		}

		let total = 0;
		for (let semaine = plage[0]; semaine <= plage[1]; semaine++) {
			const analyse = conflits.analyserSemaine(charge.plannings, semaine, charge.rejets);
			analyse.avertissements.forEach(a => console.log(`[AVERTISSEMENT] ${a}`.yellow));

			if (analyse.fichiers.length === 0) {
				console.log(`[AVERTISSEMENT] Aucun fichier valide ne couvre la semaine ${semaine}.`.yellow);
				continue;
			}
			if (analyse.fichiers.length < 2) {
				console.log(`[AVERTISSEMENT] Semaine ${semaine} : un seul planning valide (${analyse.fichiers[0]}), il en faut au moins deux pour comparer.`.yellow);
				continue;
			}
			if (analyse.conflits.length === 0) {
				console.log(`Analyse des conflits pour la semaine ${semaine} (${analyse.fichiers.join(', ')}) :`);
				console.log('Aucun conflit detecte entre les plannings charges.'.green);
				continue;
			}
			for (const c of analyse.conflits) {
				console.log(conflits.formaterConflit(c, semaine).red);
			}
			total += analyse.conflits.length;
		}

		if (total > 0) {
			console.log(`Bilan : ${total} conflit${total > 1 ? 's detectes' : ' detecte'}.`);
		}
	})

	// SPEC_5 - Ajouter ou supprimer une intervention sans conflit (section 5.6)
	.command('modifier', 'Ajouter ou supprimer une intervention dans un planning .pla, sans conflit (SPEC_5)')
	.argument('<cible>', 'Fichier .pla a modifier (chemin ou nom de fichier), ou nom de la personne')
	.option('--ajouter <texte>', 'Intervention a ajouter, par exemple "Infirmiere (C. Gross)"')
	.option('--supprimer', 'Supprimer les interventions du creneau')
	.option('--jour <jour>', 'Jour de la semaine (lundi a dimanche)')
	.option('--de <HH:MM>', 'Heure de debut (multiple de 30 minutes)')
	.option('-a <HH:MM>', 'Heure de fin, ecrite --a HH:MM comme dans le cahier (multiple de 30 minutes)')
	.option('--sortie <fichier.pla>', 'Fichier .pla a ecrire (par defaut, le fichier modifie)')
	.option('--dossier <dossier>', 'Dossier des autres plannings a verifier', { default: DOSSIER_PLANNINGS })
	.action(async ({ args, options }) => {
		const erreur = message => {
			console.error(`Erreur : ${message}`.red);
			process.exitCode = 1;
		};

		const ajout = options.ajouter !== undefined;
		if (ajout === Boolean(options.supprimer)) {
			return erreur('indiquez une action : --ajouter "<texte>" ou --supprimer.');
		}
		for (const nom of ['jour', 'de', 'a']) {
			if (options[nom] === undefined) return erreur(`parametre manquant : --${nom}.`);
		}
		if (options.sortie !== undefined && !String(options.sortie).endsWith('.pla')) {
			return erreur('le fichier de sortie doit avoir l\'extension .pla.');
		}

		let resultat;
		try {
			resultat = modifier.preparerModification({
				cible: String(args.cible),
				dossier: String(options.dossier),
				action: ajout ? 'ajouter' : 'supprimer',
				texte: options.ajouter,
				jour: options.jour,
				de: options.de,
				a: options.a
			});
		} catch (e) {
			return erreur(e.message);
		}

		if (resultat.verification) console.log(resultat.verification);
		resultat.avertissements.forEach(a => console.log(`[AVERTISSEMENT] ${a}`.yellow));

		if (resultat.refus) {
			resultat.refus.forEach(r => console.log(r.red));
			process.exitCode = 1;
			return;
		}
		if (ajout) console.log('Aucun conflit detecte.'.green);

		// SPEC_NF_6 : jamais d'écrasement sans confirmation explicite
		const sortie = options.sortie !== undefined ? String(options.sortie) : resultat.chemin;
		if (fs.existsSync(sortie)) {
			const ok = await confirmer(`Le fichier ${sortie} existe deja et sera remplace. Confirmer ? (o/n) : `);
			if (!ok) {
				console.log('Modification annulee : aucun fichier n\'a ete modifie.');
				return;
			}
		}

		try {
			modifier.enregistrer(sortie, resultat.contenu);
		} catch (e) {
			return erreur(`impossible d'ecrire ${sortie} (${e.message}).`);
		}
		console.log(resultat.resume);
		console.log(`Fichier ${sortie} enregistre.`.green);
	})

	// SPEC_6 : exporter-ics
	.command('exporter-ics', 'Exporter un planning .pla vers un fichier iCalendar (.ics, RFC 5545)')
	.argument('<fichiers...>', 'Fichier(s) .pla d\'un même domicile ou intervenant (ex. S1_19_Dom_Alberti.pla S20_Dom_Alberti.pla)')
	.option('--annee <annee>', 'Année de référence (avec --semaine ou --semaines)', { validator: cli.NUMBER })
	.option('--semaine <n>', 'Numéro de semaine ISO à exporter', { validator: cli.NUMBER })
	.option('--semaines <a-b>', 'Plage de semaines ISO à exporter (ex. 18-22)', { validator: cli.STRING })
	.option('--du <AAAA-MM-JJ>', 'Date de début de la période à exporter', { validator: cli.STRING })
	.option('--au <AAAA-MM-JJ>', 'Date de fin de la période à exporter', { validator: cli.STRING })
	.option('--sortie <fichier>', 'Fichier .ics à générer', { validator: cli.STRING, required: true })
	.action(({ args, options, logger }) => {
		const parSemaines = options.semaine !== undefined || options.semaines !== undefined;
		const parDates = options.du !== undefined || options.au !== undefined;
		if (parSemaines === parDates || (options.semaine !== undefined && options.semaines !== undefined)) {
			return logger.error("Indiquez une seule periode : --semaine <n>, --semaines <a-b> ou --du <AAAA-MM-JJ> --au <AAAA-MM-JJ>".red);
		}
		if (parDates && (options.du === undefined || options.au === undefined)) {
			return logger.error("Indiquez les deux dates : --du <AAAA-MM-JJ> --au <AAAA-MM-JJ>".red);
		}
		if (parSemaines && options.annee === undefined) {
			return logger.error("Indiquez l'annee de reference avec --annee <AAAA>".red);
		}
		if (!options.sortie.endsWith('.ics')) {
			return logger.error("Le fichier de sortie doit avoir l'extension .ics".red);
		}

		let res, periode;
		try {
			let jours;
			if (parDates) {
				jours = IcsExporter.joursEntre(options.du, options.au);
				periode = `du ${options.du} au ${options.au}`;
			} else {
				let debut = options.semaine, fin = options.semaine;
				if (options.semaines !== undefined) {
					const m = String(options.semaines).match(/^(\d+)-(\d+)$/);
					if (!m) return logger.error("Plage de semaines invalide, format attendu : --semaines <a-b>".red);
					debut = Number(m[1]);
					fin = Number(m[2]);
				}
				jours = IcsExporter.joursDesSemaines(options.annee, debut, fin);
				periode = (debut === fin ? `semaine ${debut}` : `semaines ${debut} a ${fin}`) + ` de l'annee ${options.annee}`;
			}
			res = IcsExporter.exporterIcs(args.fichiers, jours);
		} catch (e) {
			return logger.error(e.message.red);
		}

		logger.info(`Exportation du planning de ${res.entite} (${periode})...`);
		res.nonCouvertes.forEach((s) => logger.warn(`Semaine ${s} : aucun modele .pla ne la couvre, aucune intervention exportee.`.yellow));
		if (!res.ics) return logger.warn("Aucun evenement sur la periode : aucun fichier genere.".yellow);

		// Écriture dans un fichier temporaire puis renommage : jamais de .ics incomplet en cas d'erreur.
		const tmp = options.sortie + '.tmp';
		try {
			fs.writeFileSync(tmp, res.ics, 'utf8');
			fs.renameSync(tmp, options.sortie);
		} catch (e) {
			if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
			return logger.error(`Ecriture impossible : ${e.message}`.red);
		}
		logger.info(`Fichier ${options.sortie} genere avec succes (${res.nbEvenements} evenements exportes en UTC, ${res.nbCreneaux} creneaux regroupes).`.green);
	})

	// SPEC_7 : importer-ics
	.command('importer-ics', "Importer le calendrier .ics d'un intervenant liberal dans un nouveau planning .pla")
	.argument('<fichier>', 'Fichier .ics a importer')
	.option('--intervenant <nom>', 'Intervenant concerne (ex. "C. Gross")', { validator: cli.STRING, required: true })
	.option('--du <AAAA-MM-JJ>', "Debut de la periode d'importation", { validator: cli.STRING, required: true })
	.option('--au <AAAA-MM-JJ>', "Fin de la periode d'importation", { validator: cli.STRING, required: true })
	.option('--sortie <dossier>', 'Dossier ou creer le nouveau planning .pla', { validator: cli.STRING, required: true })
	.option('--plannings <dossier>', 'Dossier des plannings .pla existants (pour les conflits)', { validator: cli.STRING, default: DOSSIER_PLANNINGS })
	.option('--metier <metier>', "Metier de l'intervenant s'il n'a encore aucun planning", { validator: cli.STRING })
	.action(async ({ args, options, logger }) => {
		if (!args.fichier.endsWith('.ics')) return logger.error("Le fichier a importer doit avoir l'extension .ics".red);
		if (!fs.existsSync(args.fichier)) return logger.error(`Fichier introuvable : ${args.fichier}`.red);

		let analyse, preparation;
		try {
			analyse = IcsImporter.analyserIcs(fs.readFileSync(args.fichier, 'utf8'), options.du, options.au);
		} catch (e) {
			return logger.error(`${e.message}. Fichier refuse.`.red);
		}

		logger.info(`Analyse de ${args.fichier} : ${analyse.nbDetectes} evenements VEVENT trouves.`);
		if (analyse.nbInvalides) logger.warn(`[REJET] ${analyse.nbInvalides} evenement(s) invalide(s) (UID, DTSTAMP ou DTSTART manquant/incoherent).`.yellow);
		for (const evt of analyse.evenements) {
			logger.info(`- Evenement ${evt.numero} : "${evt.summary}" ${evt.libelle || ''}`);
			evt.avertissements.forEach((a) => logger.warn(`  [AVERTISSEMENT] ${a}`.yellow));
			if (evt.rejet) logger.warn(`  [REJET] ${evt.rejet}`.red);
		}

		try {
			const { modeles, ignores } = IcsImporter.chargerPlannings(options.plannings);
			ignores.forEach((f) => logger.warn(`Planning ignore pour la verification des conflits : ${f.message}`.yellow));
			preparation = IcsImporter.preparerImport(analyse, options.intervenant, modeles, options.metier);
		} catch (e) {
			return logger.error(e.message.red);
		}
		preparation.conflits.forEach((c) => logger.warn(
			`[CONFLIT] Evenement ${c.evenement}, ${c.jour} ${c.heure} : creneau deja occupe par "${c.texte}" (${c.source}). Occurrence non importee.`.red));

		const importables = analyse.evenements.filter((e) => e.importees > 0).length;
		const avertis = analyse.evenements.filter((e) => e.avertissements.length).length;
		const rejetes = analyse.evenements.filter((e) => e.rejet).length + analyse.nbInvalides;
		logger.info(`Recapitulatif : ${analyse.nbDetectes} detectes, ${importables} importable(s), ${avertis} avertissement(s), ${rejetes} rejete(s), ${preparation.conflits.length} conflit(s).`);
		if (!preparation.semaines.length) return logger.warn("Aucun creneau a importer : aucun fichier cree.".yellow);

		if (!(await confirmer("Confirmer l'integration dans le planning ? (o/n) : "))) return logger.warn("Importation annulee : aucun fichier modifie.".yellow);

		try {
			const crees = IcsImporter.ecrireImport(preparation, options.sortie);
			crees.forEach((c) => logger.info(`Importation terminee : fichier ${c.chemin} cree (semaine ${c.semaine}).`.green));
		} catch (e) {
			return logger.error(e.message.red);
		}
	});

// Le cahier écrit l'heure de fin "--a HH:MM", mais Caporal refuse une option
// longue d'une seule lettre : "--a" est donc transmis sous la forme "-a".
const argv = process.argv.slice(2).flatMap(arg => {
	if (arg === '--a') return ['-a'];
	if (arg.startsWith('--a=')) return ['-a', arg.slice(4)];
	return [arg];
});

cli.run(argv);
