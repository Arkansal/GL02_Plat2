const fs = require('fs');
const path = require('path');
const colors = require('colors');
const PlaParser = require('./PlaParser.js');
const IcsParser = require('./IcsParser.js');

const cli = require("@caporal/core").default;

cli
	.version('0.07')
	.command('verifier', 'Charger et valider des fichiers de planning PlanInfo')
	.argument('<file>', 'Le fichier à vérifier avec le PlaParser')
	.option('-t, --show-tokenize', 'Afficher le découpage en lignes', { validator: cli.BOOLEAN, default: false })
	.option('-s, --show-symbols', 'Afficher les lignes lues', { validator: cli.BOOLEAN, default: false })
	.action(({ args, options, logger }) => {
		const fileName = path.basename(args.file);
		const type = fileName.split('_').find(p => p === 'Dom' || p === 'Int');

		if (!type) {
			return logger.error(`Impossible de déterminer le type (Dom ou Int) dans : ${fileName}`.red);
		}

		fs.readFile(args.file, 'utf8', function (err, data) {
			if (err) {
				return logger.warn(err);
			}

			const analyzer = new PlaParser(type, options.showTokenize, options.showSymbols);
			analyzer.parse(data);

			if (analyzer.errorCount === 0) {
				logger.info(`[OK] ${fileName} est valide`.green);
				console.log(analyzer.grid);
			} else {
				logger.info(`[ERREUR] ${fileName} contient ${analyzer.errorCount} erreur(s)`.red);
			}
		});
	});

cli.run(process.argv.slice(2));