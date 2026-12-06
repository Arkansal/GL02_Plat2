const fs = require('fs');
const colors = require('colors');
const PlaParser = require('./PlaParser.js');
const IcsParser = require('./IcsParser.js');
const IcsExporter = require('./IcsExporter.js');
const IcsImporter = require('./IcsImporter.js');
const readline = require('readline/promises');

const vg = require('vega');
const vegalite = require('vega-lite');

const cli = require("@caporal/core").default;

cli.version('pla-parser-cli')
	.version('0.07')

	//TODO : Commande demandé pour les SF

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
	.option('--plannings <dossier>', 'Dossier des plannings .pla existants (pour les conflits)', { validator: cli.STRING, default: '.' })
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

		const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
		const reponse = (await rl.question("Confirmer l'integration dans le planning ? (o/n) : ")).trim().toLowerCase();
		rl.close();
		if (reponse !== 'o') return logger.warn("Importation annulee : aucun fichier modifie.".yellow);

		try {
			const crees = IcsImporter.ecrireImport(preparation, options.sortie);
			crees.forEach((c) => logger.info(`Importation terminee : fichier ${c.chemin} cree (semaine ${c.semaine}).`.green));
		} catch (e) {
			return logger.error(e.message.red);
		}
	})



	
cli.run(process.argv.slice(2));
	