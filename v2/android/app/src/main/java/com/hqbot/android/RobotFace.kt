package com.hqbot.android

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import kotlin.math.roundToInt

internal class RobotPaths(data: ShapeFaces, val model: RobotOutline) {
    val edge = data.path(model.edge)
    val inset = data.path(model.inset)
    val highlights = data.path(model.lines)
    val bounds = RectF().also { edge.computeBounds(it, true) }
}

internal class RobotParts(data: ShapeFaces) {
    private val paths = data.robotParts.getJSONObject("paths")
    val shoulders = data.path(paths.getString("SHOULDERS") + paths.getString("NECK"))
    val shoulderLight = data.path(paths.getString("SHOULDER_LIGHTS"))
    val neck = data.path(paths.getString("NECK"))
    val cut = data.path(paths.getString("NECK_LIGHT_A"))
    val secondCut = data.path(paths.getString("NECK_LIGHT_B"))
    val tuft = data.path(paths.getString("TUFT"))
    val visor = data.path(paths.getString("VISOR"))
    val band = data.path("M300 560L640 330H760L300 650Z")
    val screen = data.path("M-246 -30L-96 -138H24L-246 60Z")
    val eyes = List(6) { data.path(data.robotParts.getJSONArray("eyes").getString(it)) }
    val stem = data.path("M284 160q56 26 78 108")
    val stemLight = data.path("M322 181q30 19 46 63")
    val arc = data.path("M262 150a150 44 0 0 1 150-26")
    val bulb = data.path("M306 168a42 42 0 0 1-72 0a60 60 0 0 0 72 0z")
    val bolt = data.path("M286 56L384 150L338 164L392 276L282 172L330 158Z")
    val boltLight = data.path("M286 56L384 150L338 164L310 110Z")
    val headset = data.path("M246 594a58 95-4 1 1-116 8 58 95-4 1 1 116-8zm27 6a66 109 2 1 1-132-4 66 109 2 1 1 132 4z")
    val reflection = data.path("M148 539a51 88-4 1 1 61 142 51 88-4 0 0-61-142z")
    val fins = data.path("M236 520L74 452Q116 596 226 676Z")
    val finColor = data.path("M214 532L112 490Q140 572 206 636Z")
    val finLight = data.path("M196 528L118 494Q128 528 150 560Z")
}

internal class RobotFace(data: ShapeFaces, head: Portrait) : TilePicture {
    private val parts = data.machine
    private val style = head.style
    private val shell = data.robot(style, head.seed)
    private val model = shell.model
    private val ink = pen(faceInk)
    private val white = pen(Color.WHITE)
    private val accent = pen(data.tone(head.tone, "accent"))
    private val gleam = pen(data.tone(head.tone, "light"))
    private val deep = pen(data.tone(head.tone, "deep"))
    private val panel = pen(data.tone(head.tone, "panel"))
    private val glint = pen(Color.WHITE).apply { alpha = 22 }
    private val visorShade = pen(deep.color).apply { alpha = 98 }
    private val brush = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    private val chrome = style.shell == "chrome"
    private val painted = style.shell != "ink"
    private val skin = if (chrome) with(shell.bounds) {
        light(LinearGradient(left + width() * .2f, top, left + width() * .7f, bottom,
            intArrayOf(Color.WHITE, 0xffc9d0da.toInt(), 0xff7c8592.toInt()), null, Shader.TileMode.CLAMP))
    } else accent
    private val graphite = if (chrome) pen(0xff7c8592.toInt()) else deep
    private val coat = if (painted && style.shell != "duo") skin else ink
    private val polish = pen(Color.WHITE).apply { if (painted) alpha = 217 }
    private val frame = (9.2 / model.scale).roundToInt().toFloat()

    private fun stroke(color: Paint, width: Float, opacity: Int = 255) = brush.apply {
        this.color = color.color
        alpha = opacity
        strokeWidth = width
    }
    private fun Canvas.move(at: Point2) = translate(at.x.roundToInt().toFloat(), at.y.roundToInt().toFloat())

    private fun Canvas.torso(path: Path) {
        drawPath(path, coat)
        if (coat !== ink) drawPath(path, stroke(ink, 14f))
    }

    override fun draw(c: Canvas, pose: FacePose?) = with(c) {
        torso(parts.shoulders)
        drawPath(parts.shoulderLight, white)
        faceMotion(pose)
        val ring = style.antenna == "ring"
        if (!ring) aerials(true)
        drawPath(shell.edge, panel)
        drawPath(shell.edge, stroke(panel, if (painted) 30f else 16f))
        if (!ring) aerials(false)
        save()
        clipRect(0f, 700f, 1024f, 792f)
        torso(parts.neck)
        restore()
        if (painted) {
            drawPath(shell.edge, graphite)
            save()
            clipPath(shell.edge)
            translate(-22f, -28f)
            drawPath(shell.edge, skin)
            restore()
            drawPath(shell.edge, stroke(ink, 14f))
        } else drawPath(shell.edge, ink)
        drawPath(parts.cut, if (coat === ink) panel else white)
        drawPath(parts.secondCut, white)
        drawPath(shell.highlights, polish)
        save()
        if (model.tuft != null) {
            clipPath(shell.inset)
            move(model.tuft)
            scale(model.size.toFloat(), model.size.toFloat())
            translate(-392f, -262f)
        }
        drawPath(parts.tuft, polish)
        restore()
        ears()
        save()
        if (model.tuft != null) clipPath(shell.edge)
        move(model.visor)
        val k = (model.scale * 100).roundToInt() / 100f
        scale(k, k)
        visor()
        translate(if (pose == null) -573f else -595f, -534f)
        eye(0, pose?.left)
        eye(3, pose?.right)
        restore()
        if (ring) { aerials(true); aerials(false) }
    }

    private fun Canvas.eye(first: Int, pose: EyePose?) {
        save()
        if (pose != null) scale(pose.width, pose.height, if (first == 0) 480f else 757f, if (first == 0) 565f else 516f)
        drawPath(parts.eyes[first], accent)
        drawPath(parts.eyes[first + 1], gleam)
        drawPath(parts.eyes[first + 2], deep)
        if (first == 0) {
            drawOval(421f, 485f, 471f, 547f, white)
            drawOval(470f, 543f, 490f, 565f, white)
            drawOval(523f, 603f, 543f, 625f, white)
        } else {
            drawOval(708f, 437f, 752f, 495f, white)
            drawOval(754f, 494f, 772f, 514f, white)
            drawOval(791f, 557f, 811f, 579f, white)
        }
        restore()
    }

    private fun Canvas.lens(x: Float, y: Float, rx: Float, ry: Float) {
        save()
        translate(x, y)
        rotate(-7f)
        drawOval(-rx - 22, -ry - 22, rx + 22, ry + 22, ink)
        drawOval(-rx - 22, -ry - 22, rx + 22, ry + 22, stroke(white, frame))
        drawOval(-rx, -ry, rx, ry, visorShade)
        drawOval(-rx, -ry, rx, ry, stroke(white, frame * .7f, 140))
        drawArc(-rx, -ry, rx, ry, 196f, 60f, false, stroke(white, frame * 1.4f, 128))
        restore()
    }

    private fun Canvas.visor() {
        save()
        when (style.visor) {
            "band" -> {
                translate(-595f, -534f)
                drawPath(parts.visor, ink)
                save()
                clipPath(parts.visor)
                drawPath(parts.band, glint)
                restore()
                drawPath(parts.visor, stroke(white, frame))
            }
            "goggles" -> {
                drawLine(-115f, 31f, 162f, -18f, stroke(white, 46f + frame * 2))
                drawLine(-115f, 31f, 162f, -18f, stroke(ink, 46f))
                lens(-115f, 31f, 104f, 132f)
                lens(162f, -18f, 90f, 116f)
            }
            "screen" -> {
                rotate(-7f)
                drawRoundRect(-272f, -164f, 272f, 164f, 78f, 78f, ink)
                drawRoundRect(-272f, -164f, 272f, 164f, 78f, 78f, stroke(white, frame))
                drawRoundRect(-246f, -138f, 246f, 138f, 54f, 54f, visorShade)
                drawPath(parts.screen, glint)
            }
        }
        restore()
    }

    private fun Canvas.aerials(under: Boolean) {
        if (style.antenna == "none") return
        save()
        move(model.antenna)
        aerial(under)
        restore()
        if (style.antenna == "twin") {
            save()
            move(model.twin + Point2(362 * .8, -268 * .8))
            scale(-.8f, .8f)
            aerial(under)
            restore()
        }
    }

    private fun Canvas.aerial(under: Boolean) {
        when (style.antenna) {
            "ring" -> {
                save()
                rotate(-9f, 400f, 168f)
                if (under) drawOval(250f, 124f, 550f, 212f, stroke(panel, 58f))
                else {
                    drawOval(250f, 124f, 550f, 212f, stroke(ink, 42f))
                    drawOval(250f, 124f, 550f, 212f, stroke(accent, 22f))
                    drawPath(parts.arc, stroke(gleam, 9f))
                }
                restore()
            }
            "bolt" -> {
                val edge = if (under) panel else ink
                drawPath(parts.bolt, edge)
                drawPath(parts.bolt, stroke(edge, if (under) 44f else 28f))
                if (!under) {
                    drawPath(parts.bolt, accent)
                    drawPath(parts.boltLight, gleam)
                }
            }
            else -> if (under) {
                drawPath(parts.stem, stroke(panel, 56f))
                drawCircle(270f, 147f, 62f, panel)
            } else {
                drawPath(parts.stem, stroke(ink, 40f))
                drawPath(parts.stemLight, stroke(white, 9f))
                drawCircle(270f, 147f, 54f, ink)
                drawCircle(270f, 147f, 42f, accent)
                drawPath(parts.bulb, deep)
                drawCircle(254f, 130f, 11f, white)
            }
        }
    }

    private fun Canvas.ears() {
        save()
        move(model.ear)
        when (style.ears) {
            "headset" -> {
                drawPath(parts.headset, panel)
                drawPath(parts.headset, stroke(panel, 16f))
                drawPath(parts.headset, ink)
                drawPath(parts.reflection, white)
            }
            "bolts" -> {
                rotate(-6f, 190f, 600f)
                drawRoundRect(118f, 548f, 230f, 652f, 26f, 26f, stroke(panel, 16f))
                drawRoundRect(118f, 548f, 230f, 652f, 26f, 26f, ink)
                drawRoundRect(96f, 574f, 142f, 626f, 14f, 14f, ink)
                drawRoundRect(96f, 574f, 142f, 626f, 14f, 14f, stroke(panel, 8f))
                drawLine(158f, 566f, 158f, 634f, stroke(white, 9f))
                drawLine(186f, 566f, 186f, 634f, stroke(white, 9f))
                drawCircle(119f, 600f, 9f, accent)
            }
            "fins" -> {
                drawPath(parts.fins, panel)
                drawPath(parts.fins, stroke(panel, 30f))
                drawPath(parts.fins, ink)
                drawPath(parts.fins, stroke(ink, 12f))
                drawPath(parts.finColor, accent)
                drawPath(parts.finLight, gleam)
            }
        }
        restore()
    }
}
