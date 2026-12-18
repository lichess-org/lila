package lila.ui

import lila.ui.ScalatagsTemplate.*

object SvgHelper:

  def svgUse(src: Path, id: String, color: Option[String] = None): Tag =
    svgTag(
      widthA := "1em",
      heightA := "1em",
      aria.hidden := "true",
      attr("focusable") := "false", // ? does this exist?
      color.map(attr("color") := _)
    )(
      tag("use")(
        href := s"$src#$id",
        widthA := "100%",
        heightA := "100%"
      )
    )
