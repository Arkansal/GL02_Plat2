// PlaParser

var PlaParser = function(type, sTokenize, sParsedSymb) {
    this.type = type;
    this.showTokenize = sTokenize;
    this.showParsedSymbols = sParsedSymb;
    this.errorCount = 0;
    this.lineNumber = 0;
    this.header = null;
    this.grid = [];
    this.errors = [];
    // À true, les erreurs sont seulement gardées dans this.errors.
    this.silent = false;
};

PlaParser.prototype.errMsg = function(msg) {
    this.errorCount++;
    const message = `Ligne ${this.lineNumber} : ${msg}`;
    this.errors.push(message);
    if (!this.silent) console.log(`[ERREUR] ${message}`);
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
    // Chaque cellule est suivie d'un ';' : on retire le dernier avant de découper.
    const finale = line.endsWith(';');
    const parts = (finale ? line.slice(0, -1) : line).split(';');
    if (parts.length > 7) {
        return this.errMsg(`valeur surnumeraire "${parts.slice(7).join(';')}" apres la 7e cellule`);
    }
    if (parts.length < 7) {
        return this.errMsg(`${parts.length} cellule(s) au lieu de 7`);
    }
    if (!finale) {
        return this.errMsg(`point-virgule manquant apres la 7e cellule`);
    }
    const cellules = parts.map((raw) => this.cellule(raw.trim()));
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
        return { service: match[1], prestataire: match[2] };
    } else {
        if (val === 'Indisponible') return { indisponible: true };
        const match = val.match(/^(M\.|Mme\.|Mme) (.+?) \((.+)\)$/);
        if (!match) {
            this.errMsg(`Cellule Int invalide : "${val}"`);
            return null;
        }
        return { beneficiaire: `${match[1]} ${match[2]}`, adresse: match[3] };
    }
};

module.exports = PlaParser;