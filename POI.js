var POI = function(nm, lt, lg, r){
	this.name = nm;
	this.lat = lt;
	this.lng = lg;
	this.ratings = [].concat(r);
}
	
POI.prototype.averageRatings = function(){
	var total = this.ratings.reduce((acc, elt) => acc + parseInt(elt), 0);
	return total / this.ratings.length;

};
	
POI.prototype.addRating = function(rating){
	if(Number.isInteger(rating) && rating >= 0 && rating <= 5) {
		this.ratings.push(rating);
	}
	else {
		console.error("Invalid number (should be beetwen 0 and 5 and integer)", rating);
	}
};


module.exports = POI;