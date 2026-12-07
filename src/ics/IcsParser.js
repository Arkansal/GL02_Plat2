var VEvent = require('./VEvent');

var IcsParser = function(sTokenize, sParsedSymb) {
    this.parsedVEvent = [];
    this.version = null;
    this.prodid = null;
    this.symb = [
        "BEGIN:VCALENDAR", "END:VCALENDAR",
        "BEGIN:VEVENT", "END:VEVENT",
        "VERSION", "PRODID",
        "UID", "DTSTAMP", "DTSTART", "DTEND", "DURATION",
        "SUMMARY", "DESCRIPTION", "LOCATION",
        "RRULE", "RDATE", "EXDATE"
    ];
    this.showTokenize = sTokenize;
    this.showParsedSymbols = sParsedSymb;
    this.errorCount = 0;
};

IcsParser.prototype.tokenize = function(data) {
    data = data.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
    data = data.filter(line => line.trim() !== '');
    data = data.map(line => {
        if (line === 'BEGIN:VCALENDAR' || line === 'END:VCALENDAR' ||
            line === 'BEGIN:VEVENT' || line === 'END:VEVENT') {
            return { name: line, params: {}, value: null };
        }

        var id = line.indexOf(':');
        if (id === -1) {
            return { name: 'INVALID', params: {}, value: line };
        }

        var key = line.slice(0, id);
        var value = line.slice(id + 1);

        var parts = key.split(';');
        var name = parts[0];
        var params = {};
        for (var i = 1; i < parts.length; i++) {
            var eqIdx = parts[i].indexOf('=');
            if (eqIdx !== -1) {
                var pKey = parts[i].slice(0, eqIdx);
                var pVal = parts[i].slice(eqIdx + 1);
                params[pKey] = pVal;
            }
        }

        return { name: name, params: params, value: value };
    });

    return data;
};

IcsParser.prototype.parse = function(data) {
    var tData = this.tokenize(data);
    if (this.showTokenize) {
        console.log(tData);
    }
    this.icalendar(tData);
};

IcsParser.prototype.errMsg = function(msg, input) {
    this.errorCount++;
    var nextTok = (input && input.length > 0) ? input[0].name : 'EOF';
    console.log("Erreur d'analyse sur " + nextTok + " : " + msg);
};

IcsParser.prototype.next = function(input) {
    var curS = input.shift();
    if (this.showParsedSymbols) {
        console.log(curS);
    }
    return curS;
};

IcsParser.prototype.check = function(s, input) {
    if (input.length > 0 && input[0].name === s) {
        return true;
    }
    return false;
};

IcsParser.prototype.expect = function(s, input) {
    if (input.length > 0 && input[0].name === s) {
        this.next(input);
        return true;
    } else {
        this.errMsg("symbole " + s + " attendu", input);
        return false;
    }
};

IcsParser.prototype.icalendar = function(input) {
    this.expect("BEGIN:VCALENDAR", input);

    while (input.length > 0 &&
           !this.check("BEGIN:VEVENT", input) &&
           !this.check("BEGIN", input) &&
           !this.check("END:VCALENDAR", input)) {
        this.calprop(input);
    }

    // Vérification ICS-03 et ICS-04
    if (this.version !== "2.0") {
        this.errMsg("VERSION:2.0 manquante ou invalide (ICS-03)", input);
    }
    if (!this.prodid) {
        this.errMsg("PRODID manquant (ICS-04)", input);
    }

    while (input.length > 0 && !this.check("END:VCALENDAR", input)) {
        if (this.check("BEGIN:VEVENT", input)) {
            this.event(input);
        } else if (this.check("BEGIN", input)) {
            this.autreComp(input);
        } else {
            this.errMsg("Composant ou propriété inattendue", input);
            this.next(input);
        }
    }

    if (this.parsedVEvent.length === 0) {
        this.errMsg("Le calendrier doit contenir au moins un VEVENT (ICS-05)", input);
    }

    this.expect("END:VCALENDAR", input);
};

IcsParser.prototype.calprop = function(input) {
    var tok = this.next(input);
    if (tok.name === "INVALID") {
        this.errMsg("Ligne mal formée : " + tok.value, input);
    } else if (tok.name === "VERSION") {
        this.version = tok.value.trim();
    } else if (tok.name === "PRODID") {
        this.prodid = tok.value.trim();
    }
};

IcsParser.prototype.autreComp = function(input) {
    var startTok = this.next(input);
    var compName = startTok.value;
    while (input.length > 0) {
        if (input[0].name === "END" && input[0].value === compName) {
            this.next(input);
            return;
        }
        this.next(input);
    }
    this.errMsg("Bloc END:" + compName + " manquant", input);
};

IcsParser.prototype.event = function(input) {
    this.expect("BEGIN:VEVENT", input);
    var ev = new VEvent();

    while (input.length > 0 && !this.check("END:VEVENT", input)) {
        if (this.check("BEGIN", input)) {
            this.autreComp(input);
        } else {
            this.eventprop(input, ev);
        }
    }

    this.expect("END:VEVENT", input);

    if (!ev.isValid(false)) {
        this.errMsg("VEVENT invalide (UID, DTSTAMP ou DTSTART manquant, ou dates incohérentes)", input);
    } else {
        this.parsedVEvent.push(ev);
    }
};

// <eventprop>
IcsParser.prototype.eventprop = function(input, ev) {
    var tok = this.next(input);

    if (tok.name === "INVALID") {
        this.errMsg("Propriété VEVENT mal formée : " + tok.value, input);
        return;
    }

    switch (tok.name) {
        case "UID":
            ev.uid = tok.value.trim();
            break;
        case "DTSTAMP":
            ev.dtstamp = tok.value.trim();
            break;
        case "DTSTART":
            ev.dtstart = tok.value.trim();
            if (tok.params.TZID) ev.tzid = tok.params.TZID;
            if (tok.params.VALUE === "DATE" || ev.dtstart.length === 8) {
                ev.isAllDay = true;
            }
            break;
        case "DTEND":
            ev.dtend = tok.value.trim();
            if (tok.params.TZID) ev.tzidFin = tok.params.TZID;
            break;
        case "DURATION":
            ev.duration = tok.value.trim();
            break;
        case "SUMMARY":
            ev.summary = VEvent.unescapeText(tok.value);
            break;
        case "DESCRIPTION":
            ev.description = VEvent.unescapeText(tok.value);
            break;
        case "LOCATION":
            ev.location = VEvent.unescapeText(tok.value);
            break;
        case "RRULE":
            ev.rrule = tok.value.trim();
            break;
        case "RDATE":
            ev.rdate = ev.rdate.concat(tok.value.split(',').map(v => ({ valeur: v, tzid: tok.params.TZID || null })));
            break;
        case "EXDATE":
            ev.exdate = ev.exdate.concat(tok.value.split(',').map(v => ({ valeur: v, tzid: tok.params.TZID || null })));
            break;
        default:
            break;
    }
};

module.exports = IcsParser;