package com.jingjing.chesssprout

import android.graphics.Bitmap
import android.graphics.RectF
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt
import org.json.JSONArray
import org.json.JSONObject

/** Theme templates are learned from this user's standard initial board, not from a guessed piece font. */
class BoardRecognizer(var blackBottom: Boolean = false) {
    private var gridReady=false
    var region: RectF? = null
        set(value) {field=value;gridReady=false;lastFingerprint=null}
    var calibrated = false
        private set
    private val banks=mutableMapOf<String,MutableMap<Char,MutableList<FloatArray>>>()
    private var appearance="light"
    private var cachedTemplates: Map<Char,List<FloatArray>>?=null
    // Raw sample equality also covers antialiasing, overlays and changed backgrounds.
    // Keep these inputs separate from the distance cache, whose reference can be older.
    private val cellSamples=Array(64){IntArray(64+576)}
    private val backgrounds=arrayOfNulls<DoubleArray>(64)
    private val cellFeatures=arrayOfNulls<FloatArray>(64)
    private val cachedFeatures=arrayOfNulls<FloatArray>(64)
    private val cachedDistances=arrayOfNulls<List<Pair<Char,Double>>>(64)
    private var lastFingerprint: IntArray?=null
    private var lastObservation: Observation?=null
    private var lastBlackBottom=false
    private data class Samples(val key: List<Int>,val left: Int,val top: Int,val width: Int,val height: Int,
        val fingerprint: IntArray,val edges: IntArray,val features: IntArray,val pixels: IntArray)
    private var sampling: Samples?=null
    private val edgeCounts=IntArray(32768)
    private val edgeKeys=IntArray(64)
    private val edgeColors=IntArray(64)
    // Coordinates are calculated with the original float expressions. Copy only
    // the exact bounding rectangle containing all sampled pixels, without resize.
    private fun samples(image: Bitmap,box: RectF): Samples {
        val key=listOf(image.width,image.height,box.left.toBits(),box.top.toBits(),box.right.toBits(),box.bottom.toBits())
        var data=sampling
        if(data==null || data.key!=key) {
            fun pixel(x: Float,y: Float)=y.toInt().coerceIn(0,image.height-1)*image.width+x.toInt().coerceIn(0,image.width-1)
            val fingerprint=IntArray(64*576){index->
                val cell=index/576;val p=index%576
                pixel((box.left+(cell%8+.04f+(p%24+.5f)/24*.92f)*box.width()/8)*image.width,
                    (box.top+(cell/8+.04f+(p/24+.5f)/24*.92f)*box.height()/8)*image.height)
            }
            val left=box.left*image.width;val top=box.top*image.height
            val width=box.width()*image.width;val height=box.height()*image.height
            val edges=IntArray(64*64){index->
                val cell=index/64;val p=index%64;val edge=p%4;val step=(p/4+.5f)/16
                val dx=when(edge){0,1->step;2->.14f;else->.86f}
                val dy=when(edge){0->.14f;1->.86f;else->step}
                pixel(left+(cell%8+dx)*width/8,top+(cell/8+dy)*height/8)
            }
            val features=IntArray(64*576){index->
                val cell=index/576;val p=index%576
                pixel(left+(cell%8+.08f+(p%24+.5f)/24*.84f)*width/8,
                    top+(cell/8+.08f+(p/24+.5f)/24*.84f)*height/8)
            }
            val all=listOf(fingerprint,edges,features)
            val x0=all.minOf{a->a.minOf{it%image.width}};val x1=all.maxOf{a->a.maxOf{it%image.width}}
            val y0=all.minOf{a->a.minOf{it/image.width}};val y1=all.maxOf{a->a.maxOf{it/image.width}}
            val w=x1-x0+1;val h=y1-y0+1
            for(a in all)for(i in a.indices)a[i]=(a[i]/image.width-y0)*w+a[i]%image.width-x0
            data=Samples(key,x0,y0,w,h,fingerprint,edges,features,IntArray(w*h));sampling=data
        }
        image.getPixels(data.pixels,0,data.width,data.left,data.top,data.width,data.height)
        return data
    }
    var reusedFrames=0
        private set
    var classifiedFrames=0
        private set
    var diagnostic=""
        private set
    private val initial = "rnbqkbnrpppppppp................................PPPPPPPPRNBQKBNR"
    fun reset(rect: RectF? = region) { region = rect; calibrated = false; banks.clear() }
    fun profile(): JSONObject {
        fun serialize(templates: Map<Char,List<FloatArray>>)=JSONObject().also { data ->
            templates.forEach { (piece,variants) -> data.put(piece.toString(),JSONArray().also { list ->
                variants.forEach { feature -> list.put(JSONArray().also { values -> feature.forEach { values.put(it.toDouble()) } }) }
            }) }
        }
        val mode=if(banks.containsKey(appearance))appearance else banks.keys.first()
        return JSONObject().put("schema",2).put("appearance",mode).put("templates",serialize(banks.getValue(mode))).also { data ->
            banks.filterKeys{it!=mode}.forEach{(key,value)->data.put("alternate",JSONObject().put("schema",2).put("appearance",key).put("templates",serialize(value)))}
        }
    }
    fun loadProfile(data: JSONObject): Boolean = runCatching {
        fun parse(profile: JSONObject): Pair<String,MutableMap<Char,MutableList<FloatArray>>> {
            require(profile.getInt("schema")==2)
            val mode=profile.optString("appearance","light");require(mode=="light"||mode=="dark")
            val saved=profile.getJSONObject("templates");val loaded=mutableMapOf<Char,MutableList<FloatArray>>()
            for(piece in ".prnbqkPRNBQK") {
                val variants=saved.getJSONArray(piece.toString());require(variants.length() in 1..32)
                loaded[piece]=(0 until variants.length()).map { index ->
                    val values=variants.getJSONArray(index);require(values.length()==24*24*3)
                    FloatArray(values.length()) { i -> values.getDouble(i).also { require(it.isFinite() && abs(it)<=1) }.toFloat() }
                }.toMutableList()
            }
            return mode to loaded
        }
        val loaded=mutableMapOf(parse(data));data.optJSONObject("alternate")?.let{loaded+=parse(it)}
        banks.putAll(loaded);lastFingerprint=null;appearance=data.optString("appearance","light");calibrated=true;true
    }.getOrDefault(false)
    private fun appearanceOf(image: Bitmap,box: RectF): String {
        val luminance=(0 until 64).map { index ->
            val x=((box.left+(index%8+.08f)*box.width()/8)*image.width).toInt().coerceIn(0,image.width-1)
            val y=((box.top+(index/8+.08f)*box.height()/8)*image.height).toInt().coerceIn(0,image.height-1)
            val color=image.getPixel(x,y)
            (((color shr 16)and 255)*.2126+((color shr 8)and 255)*.7152+(color and 255)*.0722)
        }.sorted()
        return if(luminance[32]<100)"dark" else "light"
    }
    fun locate(image: Bitmap): RectF? {
        val ratio = min(1f, 440f / image.width)
        val thumb = Bitmap.createScaledBitmap(image, max(1,(image.width*ratio).toInt()), max(1,(image.height*ratio).toInt()), false)
        val w = thumb.width; val h = thumb.height; val pixels = IntArray(w*h); thumb.getPixels(pixels,0,w,0,0,w,h)
        val minimum = min(w,h); val step = max(3, minimum/75)
        var best = 0.0; var box: RectF? = null
        var bestX=0;var bestY=0;var bestSize=0
        // A candidate samples 128 pixels of each square colour. A channel sum fits
        // in 16 bits, so all three exact integer sums can travel in one Long.
        val channels=LongArray(pixels.size)
        val squared=pixels // The packed thumbnail is no longer needed after conversion.
        for(i in pixels.indices){
            val color=pixels[i]
            val r=(color ushr 16) and 255;val g=(color ushr 8) and 255;val b=color and 255
            channels[i]=r.toLong() or (g.toLong() shl 16) or (b.toLong() shl 32)
            squared[i]=r*r+g*g+b*b
        }
        val xs=IntArray(w*16);val ys=IntArray(h*16)
        var sampledSize=-1
        fun coordinates(target:IntArray,limit:Int,stride:Int,size:Int){
            for(origin in 0..limit-size)for(i in 0..15){
                val offset=if(i%2==0).08 else .92
                target[origin*16+i]=(origin+(i/2+offset)*size/8).toInt()*stride
            }
        }
        fun score(x:Int,y:Int,size:Int):Double {
            if(size!=sampledSize){
                coordinates(xs,w,1,size);coordinates(ys,h,w,size);sampledSize=size
            }
            var even=0L;var odd=0L;var squareSum=0
            for(row in 0..15){
                val base=ys[y*16+row]
                var first=0L;var second=0L
                for(pair in 0..3){
                    val col=x*16+pair*4
                    val a=base+xs[col];val b=base+xs[col+1]
                    val c=base+xs[col+2];val d=base+xs[col+3]
                    first+=channels[a]+channels[b];second+=channels[c]+channels[d]
                    squareSum+=squared[a]+squared[b]+squared[c]+squared[d]
                }
                if((row/2)%2==0){even+=first;odd+=second}else{even+=second;odd+=first}
            }
            // Means and variances have power-of-two denominators. Summing the
            // squared RGB terms together preserves the original score exactly.
            var contrast=0.0;var variance=squareSum/128.0
            for(channel in 0..2){
                val a=((even ushr (16*channel)) and 65535L)/128.0
                val b=((odd ushr (16*channel)) and 65535L)/128.0
                contrast+=abs(a-b);variance-=a*a+b*b
            }
            return if(contrast/3>8)contrast/3-sqrt(max(0.0,variance)/6)*2.8 else -1.0
        }
        var size = minimum
        while (size >= minimum*0.58) {
            var y = 0
            while (y + size <= h) {
                var x = 0
                while (x + size <= w) {
                    val value=score(x,y,size)
                    if(value>best){best=value;bestX=x;bestY=y;bestSize=size}
                    x += step
                }
                y += step
            }
            size -= step
        }
        if(bestSize>0) {
            val sx=bestX;val sy=bestY;val ss=bestSize
            for(refined in max(16,ss-step)..min(minimum,ss+step))for(y in max(0,sy-step)..min(h-refined,sy+step))for(x in max(0,sx-step)..min(w-refined,sx+step)) {
                val value=score(x,y,refined);if(value>best){best=value;bestX=x;bestY=y;bestSize=refined}
            }
            box=RectF(bestX.toFloat()/w,bestY.toFloat()/h,(bestX+bestSize).toFloat()/w,(bestY+bestSize).toFloat()/h)
        }
        if (thumb !== image) thumb.recycle()
        return if (best > 8) box else null
    }
    fun calibrate(image: Bitmap): Boolean {
        val original = region
        val rough = region ?: locate(image) ?: return false
        val box = refineInitialGrid(image,rough).also{region=it}
        val features = features(image, box)
        val arranged = initial
        val empties = features.indices.filter { arranged[it]=='.' }.map { features[it].map { v -> abs(v) }.average() }
        val occupied = features.indices.filter { arranged[it]!='.' }.map { features[it].map { v -> abs(v) }.average() }
        // A moved or obstructed board must not silently become a labelled calibration dataset.
        if (empties.any { it > 0.025 } || occupied.any { it < 0.025 } || occupied.average() < empties.average()*1.7) {
            if(original==null)region=null
            return false
        }
        val topInk=features.take(16).map{it.average()}.average()
        val bottomInk=features.takeLast(16).map{it.average()}.average()
        if(abs(topInk-bottomInk)<0.04) {if(original==null)region=null;return false}
        blackBottom=bottomInk<topInk
        val labels=if(blackBottom)initial.reversed() else initial
        appearance=appearanceOf(image,box)
        val templates=mutableMapOf<Char,MutableList<FloatArray>>()
        banks[appearance]=templates
        lastFingerprint=null
        for (i in features.indices) templates.getOrPut(labels[i]) { mutableListOf() }.add(features[i])
        calibrated = true
        gridReady=true
        return true
    }
    private fun refineInitialGrid(image: Bitmap,rough: RectF,initialPosition: Boolean=true): RectF {
        // Initial middle ranks are empty. Fit their actual colour transitions, rather
        // than retaining the coarse detector's several-pixel sampling plateau.
        val left=rough.left*image.width;val top=rough.top*image.height;val roughCell=rough.width()*image.width/8
        val radius=max(4,(roughCell*.18f).toInt())
        fun gradient(x: Float,y: Float,vertical: Boolean): Double {
            fun color(dx: Int,dy: Int)=image.getPixel((x.toInt()+dx).coerceIn(0,image.width-1),(y.toInt()+dy).coerceIn(0,image.height-1))
            val a=if(vertical)color(-1,0)else color(0,-1);val b=if(vertical)color(1,0)else color(0,1)
            return (0..2).sumOf{c->abs(((a shr(16-c*8))and 255)-((b shr(16-c*8))and 255)).toDouble()}/3
        }
        val boundaries=mutableListOf<Double>()
        fun aggregate(values: List<Double>): Double=if(initialPosition)values.sum() else values.sorted()[values.size/2]
        for(j in 1..7){
            val center=(left+j*roughCell).toInt()
            val scores=(center-radius..center+radius).map{x->x to aggregate(
                if(initialPosition)(2..5).map{row->gradient(x.toFloat(),top+(row+.5f)*roughCell,true)}
                else (0..7).flatMap{row->listOf(.1f,.9f).map{offset->gradient(x.toFloat(),top+(row+offset)*roughCell,true)}})}
            val peak=scores.maxOf{it.second};if(peak<10)return rough
            boundaries.add(scores.filter{it.second>=peak*.98}.map{it.first}.average())
        }
        val mean=boundaries.average()
        val cell=boundaries.mapIndexed{i,v->(i+1-4)*(v-mean)}.sum()/28
        val fittedLeft=mean-4*cell
        if(cell<10 || boundaries.mapIndexed{i,v->abs(v-(fittedLeft+(i+1)*cell))}.max()>cell*.05)return rough
        val tops=mutableListOf<Double>()
        for(j in 3..5){
            val center=(top+j*roughCell).toInt()
            val scores=(center-radius..center+radius).map{y->y to aggregate(
                if(initialPosition)(1..6).map{col->gradient((fittedLeft+(col+.5)*cell).toFloat(),y.toFloat(),false)}
                else (0..7).flatMap{col->listOf(.1,.9).map{offset->gradient((fittedLeft+(col+offset)*cell).toFloat(),y.toFloat(),false)}})}
            val peak=scores.maxOf{it.second};if(peak<10)return rough
            tops.add(scores.filter{it.second>=peak*.98}.map{it.first}.average()-j*cell)
        }
        val fittedTop=tops.sorted()[1];val size=cell*8
        // Full-bleed boards can fit half a pixel outside the image after sampling.
        if(fittedLeft < -1 || fittedTop < -1 || fittedLeft+size>image.width+1 || fittedTop+size>image.height+1)return rough
        return RectF((max(0.0,fittedLeft)/image.width).toFloat(),(max(0.0,fittedTop)/image.height).toFloat(),(min(image.width.toDouble(),fittedLeft+size)/image.width).toFloat(),(min(image.height.toDouble(),fittedTop+size)/image.height).toFloat())
    }
    data class Observation(val placement: String, val confidence: Double)
    fun recognize(image: Bitmap): Observation? {
        diagnostic=""
        if (!calibrated) return null
        val rough=region?:locate(image)?:return null
        val box=if(gridReady)rough else refineInitialGrid(image,rough,false).also{region=it;gridReady=true}
        val sampled=samples(image,box)
        // Compare each cell against the last classified frame, never against the
        // immediately preceding animation frame. Slow cumulative motion must count.

        if(lastBlackBottom==blackBottom && lastObservation!=null && unchanged(sampled,lastFingerprint)) {
            reusedFrames++;return lastObservation
        }
        classifiedFrames++
        val templates=banks[appearanceOf(image,box)]?:return null
        val labels = StringBuilder(); var confidence = 0.0
        var uncertain=0
        if(cachedTemplates!==templates) {
            cachedTemplates=templates;cachedFeatures.fill(null);cachedDistances.fill(null)
        }
        for(index in 0..63) {
            val feature=recognitionFeature(sampled,index)
            val distances = if(canReuseDistances(feature,cachedFeatures[index],cachedDistances[index]))cachedDistances[index]!! else templates.map { (piece, variants) ->
                var best=Double.POSITIVE_INFINITY
                for(variant in variants) {
                    if(best==0.0)break
                    best=min(best,distance(feature,variant,best))
                }
                piece to best
            }.sortedBy { it.second }.also {cachedFeatures[index]=feature;cachedDistances[index]=it}
            val first = distances[0]; val second = distances[1]
            if (first.second > 0.145 || second.second-first.second < 0.0025) {
                diagnostic+="$index:${first.first}/${first.second},${second.first}/${second.second} "
                // One uncertain square is retained only as a mask. The legal tracker
                // can accept it solely as the losing king in a unique checkmate.
                if(++uncertain>1)return null
                labels.append('?')
            } else {labels.append(first.first); confidence += (1-first.second).coerceIn(0.0,1.0)}
        }
        val physical = labels.toString(); val logical = if (blackBottom) physical.reversed() else physical
        val placement = (0..7).joinToString("/") { row ->
            val text=StringBuilder(); var empty=0
            for (col in 0..7) { val c=logical[row*8+col]; if(c=='.') empty++ else { if(empty>0) {text.append(empty);empty=0}; text.append(c) } }
            if(empty>0) text.append(empty); text.toString()
        }
        return Observation(placement, confidence/64).also {
            val fingerprint=lastFingerprint?:IntArray(sampled.fingerprint.size)
            for(i in fingerprint.indices)fingerprint[i]=sampled.pixels[sampled.fingerprint[i]]
            lastObservation=it;lastFingerprint=fingerprint;lastBlackBottom=blackBottom
        }
    }
    private fun unchanged(sampled:Samples,previous:IntArray?):Boolean {
        if(previous==null)return false
        for(cell in 0..63) {
            var total=0
            for(i in cell*576 until (cell+1)*576){
                val current=sampled.pixels[sampled.fingerprint[i]];val last=previous[i]
                if(current==last)continue
                for(channel in 0..2){
                    val shift=channel*8
                    val delta=abs(((current shr shift)and 255)-((last shr shift)and 255))
                    if(delta>12)return false
                    total+=delta
                }
            }
            // Tiny codec noise is ignored only when every cell remains unchanged.
            if(total>576*3)return false
        }
        return true
    }
    private fun distance(a: FloatArray,b: FloatArray,limit: Double): Double {
        // L1 terms are non-negative. Abandon a template only when it cannot beat
        // the same piece's best template; the top-two class margin stays exact.
        var total=0.0;val bound=limit*a.size
        for(i in a.indices) {
            total += abs(a[i]-b[i])
            if(total>=bound)return limit
        }
        return total/a.size
    }
    private fun canReuseDistances(current: FloatArray,previous: FloatArray?,distances: List<Pair<Char,Double>>?): Boolean {
        if(previous==null || distances==null)return false
        if(current===previous)return true
        val delta=distance(current,previous,Double.POSITIVE_INFINITY)
        if(delta==0.0)return true
        // Triangle inequality: every template distance changes by at most delta.
        // Reuse only if BOTH the winning class and confidence decision are proven
        // unchanged. Keep the original feature so small changes accumulate.
        return distances[0].second+delta<0.145 && distances[1].second-distances[0].second-2*delta>=0.0025
    }
    private fun features(image: Bitmap, box: RectF, existing: Samples?=null): List<FloatArray> {
        val sampled=existing?:samples(image,box)
        return (0 until 64).map { index ->
            val bg=background(sampled,index)
            FloatArray(576*3).also { values ->
                for(i in 0 until 576)writePixel(values,i,sampled.pixels[sampled.features[index*576+i]],bg)
            }
        }
    }
    private fun writePixel(values:FloatArray,index:Int,color:Int,bg:DoubleArray){
        val start=index*3
        for(c in 0..2)values[start+c]=((((color shr (16-c*8)) and 255)-bg[c])/255).toFloat()
    }
    private fun recognitionFeature(sampled:Samples,index:Int):FloatArray {
        val inputs=cellSamples[index]
        val old=cellFeatures[index]
        val lastBackground=backgrounds[index]
        var changedEdge=false
        for(i in 0 until 64){
            val color=sampled.pixels[sampled.edges[index*64+i]]
            if(inputs[i]!=color){inputs[i]=color;changedEdge=true}
        }
        val bg=if(changedEdge || lastBackground==null)background(sampled,index) else lastBackground
        backgrounds[index]=bg
        val rebuild=old==null || !bg.contentEquals(lastBackground)
        var values=if(rebuild)FloatArray(576*3) else requireNotNull(old)
        for(i in 0 until 576){
            val color=sampled.pixels[sampled.features[index*576+i]]
            if(rebuild || color!=inputs[64+i]){
                // Cached distances may still refer to old. Copy on the first edit.
                if(values===old)values=old.copyOf()
                writePixel(values,i,color,bg)
                inputs[64+i]=color
            }
        }
        cellFeatures[index]=values
        return values
    }
    private fun background(sampled:Samples,index:Int):DoubleArray {
        // Estimate the dominant edge colour. Four corner averages are unstable near
        // antialiasing, coordinate labels, and a one-pixel crop error at grid boundaries.
        var keyCount=0
        for(sample in 0 until 16)for(edge in 0..3) {
            val color=sampled.pixels[sampled.edges[index*64+sample*4+edge]]
            val key=(((color shr 19)and 31)shl 10) or (((color shr 11)and 31)shl 5) or ((color shr 3)and 31)
            edgeColors[sample*4+edge]=color
            if(edgeCounts[key]++==0)edgeKeys[keyCount++]=key
        }
        // Keep first-insertion tie breaking and original summation order,
        // matching LinkedHashMap.maxBy without per-frame maps/boxed colors.
        var bestKey=edgeKeys[0]
        for(i in 1 until keyCount)if(edgeCounts[edgeKeys[i]]>edgeCounts[bestKey])bestKey=edgeKeys[i]
        val count=edgeCounts[bestKey];val bg=DoubleArray(3)
        for(color in edgeColors) {
            val key=(((color shr 19)and 31)shl 10) or (((color shr 11)and 31)shl 5) or ((color shr 3)and 31)
            if(key==bestKey)for(c in 0..2)bg[c]+=((color shr(16-c*8))and 255).toDouble()/count
        }
        for(i in 0 until keyCount)edgeCounts[edgeKeys[i]]=0
        return bg
    }
}
