import AppKit

// Draw the two-offset folio used by the empty workspace, at each macOS size.
extension NSColor {
    convenience init(_ hex:Int) {
        self.init(srgbRed:CGFloat(hex>>16)/255,green:CGFloat((hex>>8)&255)/255,blue:CGFloat(hex&255)/255,alpha:1)
    }
}
func panel(_ x:CGFloat,_ y:CGFloat,_ w:CGFloat,_ h:CGFloat,_ r:CGFloat,_ a:Int,_ b:Int,_ shadow:CGFloat=0) {
    NSGraphicsContext.saveGraphicsState()
    let path=NSBezierPath(roundedRect:NSRect(x:x,y:y,width:w,height:h),xRadius:r,yRadius:r)
    if shadow>0 {
        let s=NSShadow()
        s.shadowBlurRadius=shadow
        s.shadowOffset=NSSize(width:0,height:-shadow*0.6)
        s.shadowColor=NSColor.black.withAlphaComponent(0.25)
        s.set()
        NSColor(b).setFill();path.fill()
        NSShadow().set()
    }
    NSGradient(starting:NSColor(a),ending:NSColor(b))!.draw(in:path,angle:-82)
    NSGraphicsContext.restoreGraphicsState()
}
func draw(){
    panel(96,96,832,832,185,0x98a96b,0x3b502b,26)
    NSGraphicsContext.saveGraphicsState()
    var t=AffineTransform()
    t.translate(x:455,y:525);t.rotate(byDegrees:14)
    (t as NSAffineTransform).concat()
    panel(-211,-267,422,534,38,0xeaf0d7,0xb3c38c,23)
    NSGraphicsContext.restoreGraphicsState()
    NSGraphicsContext.saveGraphicsState()
    var s=AffineTransform()
    s.translate(x:555,y:495);s.rotate(byDegrees:-9);(s as NSAffineTransform).concat()
    panel(-214,-272,428,550,38,0xffffff,0xf4f2ec,32)
    panel(-152,144,177,31,10,0x425342,0x354435)
    for y in [68,12,-44,-100,-156] {
        panel(-152,CGFloat(y),y == -156 ? 160:303,15,7,0xa3a8a1,0x959d92)
    }
    NSColor(0xf7d34b).withAlphaComponent(0.78).setFill()
    NSBezierPath(roundedRect:NSRect(x:-163,y:0,width:255,height:42),xRadius:7,yRadius:7).fill()
    let mark=NSBezierPath()
    mark.move(to:NSPoint(x:85,y:278));mark.line(to:NSPoint(x:158,y:278))
    mark.line(to:NSPoint(x:158,y:125));mark.line(to:NSPoint(x:121,y:150));mark.line(to:NSPoint(x:85,y:125));mark.close()
    NSGradient(starting:NSColor(0xe88449),ending:NSColor(0xc55734))!.draw(in:mark,angle:-90)
    NSGraphicsContext.restoreGraphicsState()
}
for base in [16,32,128,256,512] {
    for scale in [1,2] {
        let width=base*scale
        let image=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:width,pixelsHigh:width,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
        NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:image)
        let factor=CGFloat(width)/1024
        var t=AffineTransform();t.scale(factor);(t as NSAffineTransform).concat()
        draw()
        NSGraphicsContext.current=nil
        let path=CommandLine.arguments[1]+"/icon_\(base)x\(base)"+(scale==2 ? "@2x":"")+".png"
        try image.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:path))
    }
}
