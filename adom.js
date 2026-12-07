#!/usr/bin/env node
// Point d'entrée de la CLI : node adom.js <commande> [arguments] [options]
// (cahier des charges, section 5.1).

const fs = require('fs');
const path = require('path');
const readline = require('readline');
require('colors');
const cli = require('@caporal/core').default;

const { version } = require('./package.json');
const PlaParser = require('./src/pla/PlaParser.js');
const {
	JOURS,
	indexToHeure,
	heureToIndex,
	analyserNomFichier,
	listerFichiersPla,
	regrouperCreneaux,
	regrouperDisponibilites,
	formaterCellule
} = require('./src/pla/methodeCli.js');
const conflits = require('./src/traitements/conflits.js');
const modifier = require('./src/traitements/modifier.js');
const IcsExporter = require('./src/ics/IcsExporter.js');
const IcsImporter = require('./src/ics/IcsImporter.js');
const stats = require('./src/traitements/stats.js');

// Dossier des plannings utilisé par défaut par les commandes modifier, stats
// et importer-ics.
const DOSSIER_PLANNINGS = './data_SujetA';

// Message d'erreur commun à toutes les commandes : affiché sur la sortie
// d'erreur, avec un code de retour 1.
function erreur(message) {
	console.error(`Erreur : ${message}`.red);
	process.exitCode = 1;
}

// pluriel(1, 'fichier') donne "1 fichier", pluriel(5, 'fichier') "5 fichiers".
// Zéro reste au singulier, comme dans "0 conflit".
function pluriel(n, mot, motPluriel = mot + 's') {
	return `${n} ${n > 1 ? motPluriel : mot}`;
}

// Plannings valides d'un dossier, pour afficher et disponibilites. Les fichiers
// invalides sont ignorés sans message : la commande verifier les signale.
function chargerPlanningsValides(dossier) {
	const plannings = [];
	for (const filePath of listerFichiersPla(dossier)) {
		const fileName = path.basename(filePath);
		const { type, weekRange } = analyserNomFichier(fileName);
		if (!type) continue;

		const analyzer = new PlaParser(type, false, false);
		analyzer.silent = true;
		analyzer.parse(fs.readFileSync(filePath, 'utf8'));
		if (analyzer.errorCount > 0) continue;

		const header = analyzer.header;
		const nomComplet = type === 'Dom' ? `${header.civilite} ${header.nom}` : `${header.initiale} ${header.nom}`;
		plannings.push({ fileName, type, weekRange, header, nomComplet, grid: analyzer.grid });
	}
	return plannings;
}

// Pose une question fermée dans le terminal. Toute réponse autre que "o",
// y compris l'absence de réponse, vaut "non".
function confirmer(question) {
	return new Promise(resolve => {
		const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
		let reponse = '';
		rl.question(question, r => { reponse = r; rl.close(); });
		rl.on('close', () => resolve(reponse.trim().toLowerCase() === 'o'));
	});
}

// "--semaine 20" donne [20, 20] et "--semaines 21-52" donne [21, 52].
// Renvoie null si la saisie n'est pas une semaine ou une plage valide.
function lirePlageSemaines(options) {
	const texte = String(options.semaines !== undefined ? options.semaines : options.semaine).trim();
	const motif = options.semaines !== undefined ? /^(\d{1,2})-(\d{1,2})$/ : /^(\d{1,2})$/;
	const m = texte.match(motif);
	if (!m) return null;
	const debut = Number(m[1]);
	const fin = m[2] ? Number(m[2]) : debut;
	if (debut < 1 || fin > conflits.SEMAINE_MAX || debut > fin) return null;
	return [debut, fin];
}

cli.name('adom')
	.version(version)

	// SPEC_1 - Charger et valider des fichiers .pla
	.command('verifier', 'Charger et valider des fichiers de planning PlanInfo')
	.argument('<chemin>', 'Le fichier .pla ou le dossier à vérifier avec le PlaParser')
	.option('-t, --show-tokenize', 'Afficher le découpage en lignes', { validator: cli.BOOLEAN, default: false })
	.option('-s, --show-symbols', 'Afficher les lignes lues', { validator: cli.BOOLEAN, default: false })
	.action(({ args, options }) => {
		if (!fs.existsSync(args.chemin)) {
			return erreur(`Chemin introuvable : ${args.chemin}`);
		}

		const fichiers = listerFichiersPla(args.chemin);
		if (fichiers.length === 0) {
			return erreur(`Aucun fichier .pla dans ${args.chemin}.`);
		}

		console.log(`Analyse de ${pluriel(fichiers.length, 'fichier')} dans ${args.chemin} :`);
		let valides = 0;
		let invalides = 0;

		for (const filePath of fichiers) {
			// Chemin affiché relatif au dossier analysé, avec des "/" comme dans le cahier.
			const affiche = (path.relative(args.chemin, filePath) || path.basename(filePath)).split(path.sep).join('/');
			const { type, weekRange } = analyserNomFichier(path.basename(filePath));

			if (!type) {
				console.log(`[ERREUR] ${affiche}  Nom de fichier sans type de vue (Dom ou Int attendu)`.red);
				invalides++;
				continue;
			}

			const analyzer = new PlaParser(type, options.showTokenize, options.showSymbols);
			analyzer.silent = true;
			analyzer.parse(fs.readFileSync(filePath, 'utf8'));

			if (analyzer.errorCount > 0) {
				console.log(`[ERREUR] ${affiche}  ${analyzer.errors.join('\n         ')}`.red);
				invalides++;
				continue;
			}

			const role = type === 'Dom'
				? `Domicile : ${analyzer.header.civilite} ${analyzer.header.nom}`
				: `Intervenant : ${analyzer.header.initiale} ${analyzer.header.nom}`;
			const semaines = weekRange[0] === weekRange[1]
				? `semaine ${weekRange[0]}`
				: `semaines ${weekRange[0]} a ${weekRange[1]}`;
			console.log(`[OK]  ${affiche} (${role}, ${semaines})`.green);
			valides++;
		}

		console.log(`Bilan : ${pluriel(valides, 'fichier valide', 'fichiers valides')}, ${pluriel(invalides, 'fichier')} en erreur.`);
		if (invalides > 0) process.exitCode = 1;
	})

	// SPEC_2 - Consulter le planning hebdomadaire
	.command('afficher', 'Consulter le planning hebdomadaire d’un domicile ou d’un intervenant')
	.argument('<name>', "Nom du beneficiaire ou de l'intervenant, avec ou sans civilite (Alberti, \"M. Alberti\")")
	.option('--semaine <n>', 'Numero de la semaine demandee (1 a 53)', { validator: cli.NUMBER, required: true })
	.option('--jour <jour>', 'Filtre optionnel sur un jour (lundi..dimanche)', { validator: cli.STRING })
	.option('--dossier <chemin>', 'Dossier contenant les fichiers .pla', { validator: cli.STRING, default: DOSSIER_PLANNINGS })
	.action(({ args, options }) => {
		const semaine = options.semaine;
		if (!Number.isInteger(semaine) || semaine < 1 || semaine > conflits.SEMAINE_MAX) {
			return erreur(`Numero de semaine invalide (${semaine}) : attendu entre 1 et ${conflits.SEMAINE_MAX}.`);
		}

		let filtreJour = null;
		if (options.jour) {
			filtreJour = options.jour.toLowerCase();
			if (!JOURS.includes(filtreJour)) {
				return erreur(`Jour invalide : "${options.jour}". Valeurs attendues : ${JOURS.join(', ')}.`);
			}
		}

		const plannings = chargerPlanningsValides(options.dossier);
		const recherche = args.name.toLowerCase();
		const personne = plannings.filter(p => p.nomComplet.toLowerCase().includes(recherche));
		if (personne.length === 0) {
			const noms = [...new Set(plannings.map(p => p.nomComplet))].join(', ');
			return erreur(`Nom inconnu : "${args.name}". Noms disponibles : ${noms || 'aucun'}.`);
		}
		const planningTrouve = personne.find(p => semaine >= p.weekRange[0] && semaine <= p.weekRange[1]);
		if (!planningTrouve) {
			return erreur(`Aucun planning disponible pour ${personne[0].nomComplet} sur la semaine ${semaine}.`);
		}

		const { fileName, type, header, grid } = planningTrouve;
		const precision = type === 'Dom' ? header.adresse : header.metier;
		console.log(`Planning de ${planningTrouve.nomComplet} (${precision}) - Semaine ${semaine} (${fileName})`.cyan);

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
			console.log(`- ${jourCap} : ${texteJour}`);
		});

		const heures = Math.floor((totalCreneaux * 30) / 60);
		const minutes = String((totalCreneaux * 30) % 60).padStart(2, '0');
		console.log(`Total : ${pluriel(totalInterventions, 'intervention')} (${pluriel(totalCreneaux, 'creneau', 'creneaux')} de 30 min, soit ${heures}h${minutes}).`.green);
	})

	// SPEC_3 - Rechercher des interventions et trouver des créneaux libres communs
	.command('disponibilites', 'Rechercher des interventions et trouver des creneaux libres communs')
	.alias('disponibilités')
	.argument('[personnes...]', 'Noms des personnes a comparer')
	.option('--semaine <n>', 'Numero de la semaine demandee (1 a 53)', { validator: cli.NUMBER, required: true })
	.option('--jour <jour>', 'Jour de la semaine (lundi..dimanche)', { validator: cli.STRING })
	.option('--de <heure>', 'Heure de debut de la plage (ex: 07:00)', { validator: cli.STRING })
	.option('-a, --fin <heure>', 'Heure de fin de la plage, saisie sous la forme --a HH:MM (ex: 19:00)', { validator: cli.STRING })
	.option('--recherche <texte>', "Critere de recherche d'interventions (nom ou service)", { validator: cli.STRING })
	.option('--dossier <chemin>', 'Dossier contenant les fichiers .pla', { validator: cli.STRING, default: DOSSIER_PLANNINGS })
	.action(({ args, options }) => {
		const semaine = options.semaine;
		if (!Number.isInteger(semaine) || semaine < 1 || semaine > conflits.SEMAINE_MAX) {
			return erreur(`Numero de semaine invalide (${semaine}) : attendu entre 1 et ${conflits.SEMAINE_MAX}.`);
		}

		let filtreJour = null;
		if (options.jour) {
			filtreJour = options.jour.toLowerCase();
			if (!JOURS.includes(filtreJour)) {
				return erreur(`Jour invalide : "${options.jour}". Valeurs attendues : ${JOURS.join(', ')}.`);
			}
		}

		let kDebutPlage = 0;
		let kFinPlage = 48;

		if (options.de) {
			kDebutPlage = heureToIndex(options.de);
			if (kDebutPlage === -1) {
				return erreur(`Heure de debut invalide ("${options.de}") : format HH:MM, multiple de 30 minutes.`);
			}
		}

		if (options.fin) {
			kFinPlage = heureToIndex(options.fin);
			if (kFinPlage === -1) {
				return erreur(`Heure de fin invalide ("${options.fin}") : format HH:MM, multiple de 30 minutes.`);
			}
		}

		if (kDebutPlage >= kFinPlage) {
			return erreur("L'heure de debut doit etre anterieure a l'heure de fin.");
		}

		const planningsSemaine = chargerPlanningsValides(options.dossier)
			.filter(p => semaine >= p.weekRange[0] && semaine <= p.weekRange[1]);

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
							console.log(`- [${p.type}] ${p.nomComplet} | ${jour} ${indexToHeure(inter.kDebut)} a ${indexToHeure(inter.kFin)} : ${texteCell}`);
							nbTrouves++;
						}
					}
				});
			}

			if (nbTrouves === 0) {
				console.log('Aucun créneau correspondant');
			}
			return;
		}

		if (!args.personnes || args.personnes.length === 0) {
			return erreur('Parametre manquant : indiquez les personnes a comparer ou --recherche <texte>.');
		}

		const planningsCibles = [];
		for (const personne of args.personnes) {
			const recherche = personne.toLowerCase();
			const trouve = planningsSemaine.find(p => p.nomComplet.toLowerCase().includes(recherche));
			if (!trouve) {
				return erreur(`Aucun planning valide pour "${personne}" sur la semaine ${semaine}.`);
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

		console.log(`Creneaux libres communs entre ${nomsAffiches} (${infoContexte}) :`);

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
					console.log(`- ${indexToHeure(pl.kDebut)} a ${indexToHeure(pl.kFin)} (${labelCreneau})`);
				} else {
					console.log(`- ${jour} : ${indexToHeure(pl.kDebut)} a ${indexToHeure(pl.kFin)} (${labelCreneau})`);
				}
			}
		});

		if (totalPlages === 0) {
			console.log('Aucun créneau correspondant');
		}
	})

	// SPEC_4 - Détecter les conflits entre plannings
	.command('conflits', "Detecter les conflits entre plannings de domiciles et d'intervenants (SPEC_4)")
	.argument('<dossier>', 'Dossier de plannings .pla')
	.option('--semaine <n>', 'Numero de semaine ISO a analyser')
	.option('--semaines <a-b>', 'Plage de semaines a analyser, par exemple 21-52')
	.action(({ args, options }) => {
		if (options.semaine === undefined && options.semaines === undefined) {
			return erreur('Indiquez --semaine <n> ou --semaines <a-b>.');
		}
		const plage = lirePlageSemaines(options);
		if (!plage) {
			return erreur(`Numero de semaine invalide (attendu entre 1 et ${conflits.SEMAINE_MAX}, par exemple --semaine 20 ou --semaines 21-52).`);
		}

		let charge;
		try {
			charge = conflits.chargerDossier(args.dossier);
		} catch (e) {
			return erreur(e.message);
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

	// SPEC_5 - Ajouter ou supprimer une intervention sans conflit
	.command('modifier', 'Ajouter ou supprimer une intervention dans un planning .pla, sans conflit (SPEC_5)')
	.argument('<cible>', 'Fichier .pla a modifier (chemin ou nom de fichier), ou nom de la personne')
	.option('--ajouter <texte>', 'Intervention a ajouter, par exemple "Infirmiere (C. Gross)"')
	.option('--supprimer', 'Supprimer les interventions du creneau')
	.option('--jour <jour>', 'Jour de la semaine (lundi a dimanche)')
	.option('--de <HH:MM>', 'Heure de debut (multiple de 30 minutes)')
	.option('-a <HH:MM>', 'Heure de fin, saisie sous la forme --a HH:MM (multiple de 30 minutes)')
	.option('--sortie <fichier.pla>', 'Fichier .pla a ecrire (par defaut, le fichier modifie)')
	.option('--dossier <dossier>', 'Dossier des autres plannings a verifier', { default: DOSSIER_PLANNINGS })
	.action(async ({ args, options }) => {
		const ajout = options.ajouter !== undefined;
		if (ajout === Boolean(options.supprimer)) {
			return erreur('Indiquez une action : --ajouter "<texte>" ou --supprimer.');
		}
		for (const nom of ['jour', 'de', 'a']) {
			if (options[nom] === undefined) return erreur(`Parametre manquant : --${nom}.`);
		}
		if (options.sortie !== undefined && !String(options.sortie).endsWith('.pla')) {
			return erreur("Le fichier de sortie doit avoir l'extension .pla.");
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

		// SPEC_NF_6 : aucun fichier existant n'est remplacé sans confirmation explicite.
		const sortie = options.sortie !== undefined ? String(options.sortie) : resultat.chemin;
		if (fs.existsSync(sortie)) {
			const confirme = await confirmer(`Le fichier ${sortie} existe deja et sera remplace. Confirmer ? (o/n) : `);
			if (!confirme) {
				console.log("Modification annulee : aucun fichier n'a ete modifie.");
				return;
			}
		}

		try {
			modifier.enregistrer(sortie, resultat.contenu);
		} catch (e) {
			return erreur(`Impossible d'ecrire ${sortie} (${e.message}).`);
		}
		console.log(resultat.resume);
		console.log(`Fichier ${sortie} enregistre.`.green);
	})

	// SPEC_6 - Exporter un planning au format iCalendar
	.command('exporter-ics', 'Exporter un planning .pla vers un fichier iCalendar (.ics, RFC 5545)')
	.argument('<fichiers...>', 'Fichier(s) .pla d\'un même domicile ou intervenant (ex. S1_19_Dom_Alberti.pla S20_Dom_Alberti.pla)')
	.option('--annee <annee>', 'Année de référence (avec --semaine ou --semaines)', { validator: cli.NUMBER })
	.option('--semaine <n>', 'Numéro de semaine ISO à exporter', { validator: cli.NUMBER })
	.option('--semaines <a-b>', 'Plage de semaines ISO à exporter (ex. 18-22)', { validator: cli.STRING })
	.option('--du <AAAA-MM-JJ>', 'Date de début de la période à exporter', { validator: cli.STRING })
	.option('--au <AAAA-MM-JJ>', 'Date de fin de la période à exporter', { validator: cli.STRING })
	.option('--sortie <fichier>', 'Fichier .ics à générer', { validator: cli.STRING, required: true })
	.option('--dossier <chemin>', 'Dossier où chercher un fichier .pla donné par son seul nom', { validator: cli.STRING, default: DOSSIER_PLANNINGS })
	.action(({ args, options }) => {
		const parSemaines = options.semaine !== undefined || options.semaines !== undefined;
		const parDates = options.du !== undefined || options.au !== undefined;
		if (parSemaines === parDates || (options.semaine !== undefined && options.semaines !== undefined)) {
			return erreur("Indiquez une seule periode : --semaine <n>, --semaines <a-b> ou --du <AAAA-MM-JJ> --au <AAAA-MM-JJ>");
		}
		if (parDates && (options.du === undefined || options.au === undefined)) {
			return erreur("Indiquez les deux dates : --du <AAAA-MM-JJ> --au <AAAA-MM-JJ>");
		}
		if (parSemaines && options.annee === undefined) {
			return erreur("Indiquez l'annee de reference avec --annee <AAAA>");
		}
		if (!options.sortie.endsWith('.ics')) {
			return erreur("Le fichier de sortie doit avoir l'extension .ics");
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
					if (!m) return erreur("Plage de semaines invalide, format attendu : --semaines <a-b>");
					debut = Number(m[1]);
					fin = Number(m[2]);
				}
				jours = IcsExporter.joursDesSemaines(options.annee, debut, fin);
				periode = (debut === fin ? `semaine ${debut}` : `semaines ${debut} a ${fin}`) + ` de l'annee ${options.annee}`;
			}
			// Un nom de fichier seul (S20_Dom_Alberti.pla) est cherché dans le dossier des plannings.
			const disponibles = listerFichiersPla(options.dossier);
			const fichiers = args.fichiers.map(f => fs.existsSync(f)
				? f
				: disponibles.find(p => path.basename(p) === path.basename(f)) || f);
			res = IcsExporter.exporterIcs(fichiers, jours);
		} catch (e) {
			return erreur(e.message);
		}

		console.log(`Exportation du planning de ${res.entite} (${periode})...`);
		res.nonCouvertes.forEach((s) => console.log(`Semaine ${s} : aucun modele .pla ne la couvre, aucune intervention exportee.`.yellow));
		if (!res.ics) return console.log("Aucun evenement sur la periode : aucun fichier genere.".yellow);

		// Écriture dans un fichier temporaire, puis renommage : un .ics n'est jamais écrit à moitié.
		const tmp = options.sortie + '.tmp';
		try {
			fs.writeFileSync(tmp, res.ics, 'utf8');
			fs.renameSync(tmp, options.sortie);
		} catch (e) {
			if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
			return erreur(`Ecriture impossible : ${e.message}`);
		}
		console.log(`Fichier ${options.sortie} genere avec succes (${res.nbEvenements} evenements exportes en UTC, ${res.nbCreneaux} creneaux regroupes).`.green);
	})

	// SPEC_7 - Importer le calendrier iCalendar d'un intervenant
	.command('importer-ics', "Importer le calendrier .ics d'un intervenant liberal dans un nouveau planning .pla")
	.argument('<fichier>', 'Fichier .ics a importer')
	.option('--intervenant <nom>', 'Intervenant concerne (ex. "C. Gross")', { validator: cli.STRING, required: true })
	.option('--du <AAAA-MM-JJ>', "Debut de la periode d'importation", { validator: cli.STRING, required: true })
	.option('--au <AAAA-MM-JJ>', "Fin de la periode d'importation", { validator: cli.STRING, required: true })
	.option('--sortie <dossier>', 'Dossier ou creer le nouveau planning .pla', { validator: cli.STRING, required: true })
	.option('--plannings <dossier>', 'Dossier des plannings .pla existants (pour les conflits)', { validator: cli.STRING, default: DOSSIER_PLANNINGS })
	.option('--metier <metier>', "Metier de l'intervenant s'il n'a encore aucun planning", { validator: cli.STRING })
	.action(async ({ args, options }) => {
		if (!args.fichier.endsWith('.ics')) return erreur("Le fichier a importer doit avoir l'extension .ics");
		if (!fs.existsSync(args.fichier)) return erreur(`Fichier introuvable : ${args.fichier}`);

		let analyse, preparation;
		try {
			analyse = IcsImporter.analyserIcs(fs.readFileSync(args.fichier, 'utf8'), options.du, options.au);
		} catch (e) {
			return erreur(`${e.message}. Fichier refuse.`);
		}

		console.log(`Analyse de ${args.fichier} : ${analyse.nbDetectes} evenements VEVENT trouves.`);
		if (analyse.nbInvalides) console.log(`[REJET] ${analyse.nbInvalides} evenement(s) invalide(s) (UID, DTSTAMP ou DTSTART manquant/incoherent).`.yellow);
		for (const evt of analyse.evenements) {
			console.log(`- Evenement ${evt.numero} : "${evt.summary}" ${evt.libelle || ''}`);
			evt.avertissements.forEach((a) => console.log(`  [AVERTISSEMENT] ${a}`.yellow));
			if (evt.rejet) console.log(`  [REJET] ${evt.rejet}`.red);
		}

		try {
			const { modeles, ignores } = IcsImporter.chargerPlannings(options.plannings);
			ignores.forEach((f) => console.log(`Planning ignore pour la verification des conflits : ${f.message}`.yellow));
			preparation = IcsImporter.preparerImport(analyse, options.intervenant, modeles, options.metier);
		} catch (e) {
			return erreur(e.message);
		}
		preparation.conflits.forEach((c) => console.log(
			`[CONFLIT] Evenement ${c.evenement}, ${c.jour} ${c.heure} : creneau deja occupe par "${c.texte}" (${c.source}). Occurrence non importee.`.red));

		const importables = analyse.evenements.filter((e) => e.importees > 0).length;
		const avertis = analyse.evenements.filter((e) => e.avertissements.length).length;
		const rejetes = analyse.evenements.filter((e) => e.rejet).length + analyse.nbInvalides;
		console.log(`Recapitulatif : ${pluriel(analyse.nbDetectes, 'detecte')}, ${pluriel(importables, 'importable')}, `
			+ `${pluriel(avertis, 'avertissement')}, ${pluriel(rejetes, 'rejete')}, ${pluriel(preparation.conflits.length, 'conflit')}.`);
		if (!preparation.semaines.length) return console.log("Aucun creneau a importer : aucun fichier cree.".yellow);

		if (!(await confirmer("Confirmer l'integration dans le planning ? (o/n) : "))) return console.log("Importation annulee : aucun fichier modifie.".yellow);

		try {
			const crees = IcsImporter.ecrireImport(preparation, options.sortie);
			crees.forEach((c) => console.log(`Importation terminee : fichier ${c.chemin} cree (semaine ${c.semaine}).`.green));
		} catch (e) {
			return erreur(e.message);
		}
	})

	// SPEC_8 - Générer les graphiques du rapport d'activité
	.command('stats', "Generer un graphique du rapport d'activite d'un domicile (SPEC_8)")
	.argument('<domicile>', 'Nom du domicile, par exemple Alberti')
	.option('--type <type>', 'interventions-semaine ou intervenants-jour')
	.option('--semaine <n>', 'Semaine ISO (pour intervenants-jour)')
	.option('--sortie <fichier>', 'Fichier image a creer (.svg ou .png)')
	.option('--annee <AAAA>', "Annee de reference, qui fixe le nombre de semaines ISO (52 ou 53) ; par defaut l'annee en cours")
	.option('--dossier <dossier>', 'Dossier des plannings', { default: DOSSIER_PLANNINGS })
	.action(async ({ args, options }) => {
		const type = options.type;
		if (type !== 'interventions-semaine' && type !== 'intervenants-jour') {
			return erreur('Indiquez --type interventions-semaine ou --type intervenants-jour.');
		}
		if (options.sortie === undefined) return erreur('Parametre manquant : --sortie <fichier.svg|fichier.png>.');
		const sortie = String(options.sortie);
		if (!/\.(svg|png)$/i.test(sortie)) return erreur("Le fichier de sortie doit avoir l'extension .svg ou .png.");

		const annee = options.annee === undefined ? new Date().getFullYear() : Number(options.annee);
		if (!/^\d{4}$/.test(String(annee))) return erreur(`Annee invalide : "${options.annee}" (format AAAA).`);
		const nbSemaines = stats.nombreSemainesISO(annee);

		let fichiers;
		try {
			const charge = conflits.chargerDossier(String(options.dossier));
			fichiers = stats.fichiersDuDomicile(String(args.domicile), charge.plannings, charge.rejets);
		} catch (e) {
			return erreur(e.message);
		}
		const nom = fichiers[0].nom;

		let specification;
		if (type === 'interventions-semaine') {
			const valeurs = stats.interventionsParSemaine(fichiers, annee);
			console.log(`Calcul du nombre d'interventions par semaine pour ${nom} (annee ${annee}, ${nbSemaines} semaines ISO) :`);
			const textes = valeurs.map(v => `S${v.semaine} : ${v.interventions === null ? 'non couverte' : v.interventions}`);
			for (let i = 0; i < textes.length; i += 10) console.log(textes.slice(i, i + 10).join(' | '));
			specification = stats.graphiqueInterventionsSemaine(nom, annee, valeurs);
		} else {
			if (options.semaine === undefined) return erreur('Parametre manquant : --semaine <n>.');
			const semaine = Number(options.semaine);
			if (!Number.isInteger(semaine) || semaine < 1 || semaine > nbSemaines) {
				return erreur(`Numero de semaine invalide : ${options.semaine} (l'annee ${annee} compte ${nbSemaines} semaines ISO).`);
			}
			const modele = stats.modeleDeLaSemaine(fichiers, semaine);
			if (!modele) return erreur(`Aucun planning de ${nom} ne couvre la semaine ${semaine}.`);

			const valeurs = stats.intervenantsParJour(modele);
			console.log(`Calcul du nombre d'intervenants par jour pour ${nom} (semaine ${semaine}) :`);
			const joursAffiches = stats.JOURS.map(j => j.charAt(0).toUpperCase() + j.slice(1));
			console.log(valeurs.map((n, i) => `${joursAffiches[i]} : ${n}`).join(' | '));
			specification = stats.graphiqueIntervenantsJour(nom, semaine, valeurs);
		}

		try {
			await stats.exporterGraphique(specification, sortie);
		} catch (e) {
			return erreur(`Impossible d'enregistrer le graphique ${sortie} : ${e.message}`);
		}
		console.log(`Graphique enregistre dans ${sortie}`);
	});

// Le cahier des charges note l'heure de fin "--a HH:MM", mais Caporal refuse
// une option longue d'une seule lettre : "--a" est transmis sous la forme "-a".
const argv = process.argv.slice(2).flatMap(arg => {
	if (arg === '--a') return ['-a'];
	if (arg.startsWith('--a=')) return ['-a', arg.slice(4)];
	return [arg];
});

cli.run(argv);
