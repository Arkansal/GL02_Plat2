// PlaParser

var PlaParser = function(type, sTokenize, sParsedSymb) {
    this.type = type;
    this.showTokenize = sTokenize;
    this.showParsedSymbols = sParsedSymb;
    this.errorCount = 0;
    this.lineNumber = 0;
    this.header = null;
    this.grid = [];
};

PlaParser.prototype.errMsg = function(msg) {
    this.errorCount++;
    console.log(`[ERREUR] Ligne ${this.lineNumber} : ${msg}`);
};

PlaParser.prototype.tokenize = function(data) {
    var separator = /\r?\n/;
    return data.replace(/\r?\n$/, '').split(separator);
};

PlaParser.prototype.parse = function(data) {
    var lines = this.tokenize(data);
    if (this.showTokenize) {
        console.log(lines);
    }
    this.enTete(lines);
    this.declarationJours(lines);
    this.grille(lines);
};

PlaParser.prototype.next = function(lines) {
    this.lineNumber++;
    const line = lines.shift();
    if (this.showParsedSymbols) console.log(`L${this.lineNumber}:`, line);
    return line;
};

PlaParser.prototype.enTete = function(lines) {
    const line = this.next(lines);
    if (!line) return this.errMsg("Fichier vide, en-tête manquant");

    if (this.type === 'Dom') {
        const match = line.match(/^### (M\.|Mme\.|Mme) (.+?) -- (.+)$/);
        if (!match) return this.errMsg("En-tête Dom invalide");
        this.header = { civilite: match[1], nom: match[2], adresse: match[3] };
    } else if (this.type === 'Int') {
        const match = line.match(/^### ([A-Za-zÀ-ÿ]\.) (.+?) -- (.+)$/);
        if (!match) return this.errMsg("En-tête Int invalide");
        this.header = { initiale: match[1], nom: match[2], metier: match[3] };
    } else {
        return this.errMsg("Type d'en-tête inconnu");
    }
};

PlaParser.prototype.declarationJours = function(lines) {
    const line = this.next(lines);
    const jours = "lundi;mardi;mercredi;jeudi;vendredi;samedi;dimanche";
    if (line !== jours) {
        this.errMsg(`Déclaration des jours invalide (attendu: "${jours}")`);
    }
};

PlaParser.prototype.grille = function(lines) {
    if (lines.length !== 48) {
        this.errMsg(`Nombre de créneaux incorrect : ${lines.length} lignes trouvées au lieu de 48`);
    }
    while (lines.length > 0) {
        this.ligneCreneau(lines);
    }
};

PlaParser.prototype.ligneCreneau = function(lines) {
    const line = this.next(lines);
    const parts = line.split(';');
    if (parts.length !== 8 || parts[7] !== '') {
        return this.errMsg(`Nombre de cellules ou séparateur ';' invalide (trouvé ${parts.length - 1} cellules)`);
    }
    const cellules = parts.slice(0, 7).map((raw) => this.cellule(raw.trim()));
    this.grid.push(cellules);
};

PlaParser.prototype.cellule = function(val) {
    if (val === 'vide') return null;

    if (this.type === 'Dom') {
        const match = val.match(/^([A-Za-zÀ-ÿ-]+)\s*\((.+)\)$/);
        if (!match) {
            this.errMsg(`Cellule Dom invalide : "${val}"`);
            return null;
        }
        return { service: match[1], prestataire: match[2], brut: val };
    } else {
        if (val === 'Indisponible') return { indisponible: true, brut: val };
        const match = val.match(/^(M\.|Mme\.|Mme) (.+?) \((.+)\)$/);
        if (!match) {
            this.errMsg(`Cellule Int invalide : "${val}"`);
            return null;
        }
        return { beneficiaire: `${match[1]} ${match[2]}`, adresse: match[3], brut: val };
    }
};

module.exports = PlaParser;