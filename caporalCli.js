const fs = require('fs');
const colors = require('colors');
const PlaParser = require('./PlaParser.js');
const IcsParser = require('./IcsParser.js');
const IcsExporter = require('./IcsExporter.js');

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


	
cli.run(process.argv.slice(2));
	