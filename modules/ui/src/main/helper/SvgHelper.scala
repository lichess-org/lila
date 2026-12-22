package lila.ui

import lila.ui.ScalatagsTemplate.*

object SvgHelper:

  def svgUse(src: Path, color: Option[String] = None, id: String = "icon"): Tag =
    svgTag(
      aria.hidden := "true",
      tabindex := "-1",
      color.map(attr("color") := _)
    )(
      tag("use")(
        href := s"$src#$id",
        widthA := "100%",
        heightA := "100%"
      )
    )
