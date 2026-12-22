package lila.ui

import lila.ui.ScalatagsTemplate.*

object SvgHelper:

  def svgUse(src: Path): Tag =
    svgTag(
      aria.hidden := "true",
      tabindex := "-1"
    )(
      tag("use")(
        href := s"$src#icon",
        widthA := "100%",
        heightA := "100%"
      )
    )
