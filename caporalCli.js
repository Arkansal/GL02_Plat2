const fs = require('fs');
const colors = require('colors');
const PlaParser = require('./PlaParser.js');
const IcsParser = require('./IcsParser.js');

const vg = require('vega');
const vegalite = require('vega-lite');

const cli = require("@caporal/core").default;

cli.version('pla-parser-cli')
	.version('0.07')

	//TODO : Commande demandé pour les SF


	
cli.run(process.argv.slice(2));
	