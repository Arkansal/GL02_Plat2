var VEvent = function() {
    this.uid = null;
    this.dtstamp = null;
    this.dtstart = null;
    this.dtend = null;
    this.duration = null;
    this.summary = null;
    this.description = null;
    this.location = null;
    this.rrule = null;
    this.rdate = [];
    this.exdate = [];
    this.tzid = null;
    this.tzidFin = null;
    this.isAllDay = false;
};

VEvent.unescapeText = function(text) {
    if (!text) return text;
    return text
        .replace(/\\[nN]/g, '\n')
        .replace(/\\;/g, ';')
        .replace(/\\,/g, ',')
        .replace(/\\\\/g, '\\');
};

VEvent.escapeText = function(text) {
    if (!text) return '';
    return text
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r?\n/g, '\\n');
};

VEvent.prototype.isValid = function(isExport) {
    if (!this.uid || !this.dtstamp || !this.dtstart) return false;
    if (isExport && !this.dtend) return false;
    // Comparaison textuelle valable seulement si début et fin sont dans le même fuseau.
    var memeFuseau = this.tzidFin === this.tzid && /Z$/.test(this.dtend) === /Z$/.test(this.dtstart);
    if (this.dtend && memeFuseau && this.dtend <= this.dtstart) return false;
    return true;
};

VEvent.prototype.toCelluleInt = function() {
    var regexBenef = /^(M\.|Mme\.|Mme) .+? \(.+\)$/;
    if (this.summary && regexBenef.test(this.summary)) {
        return this.summary;
    }
    return 'Indisponible';
};

VEvent.prototype.toIcs = function() {
    var lines = [
        'BEGIN:VEVENT',
        'UID:' + this.uid,
        'DTSTAMP:' + this.dtstamp,
        'DTSTART:' + this.dtstart,
        'DTEND:' + this.dtend,
        'SUMMARY:' + VEvent.escapeText(this.summary)
    ];
    if (this.description) {
        lines.push('DESCRIPTION:' + VEvent.escapeText(this.description));
    }
    if (this.location) {
        lines.push('LOCATION:' + VEvent.escapeText(this.location));
    }
    lines.push('END:VEVENT');
    return lines.join('\r\n');
};

module.exports = VEvent;