package lila.ui

import lila.ui.ScalatagsTemplate.*

object SvgHelper:

  def svgUse(src: Path): Tag =
    svgTag(
      widthA := "1em",
      heightA := "1em",
      style := "outline: none",
      aria.hidden := "true",
      tabindex := "-1"
    )(
      tag("use")(
        href := s"$src#icon",
        widthA := "100%",
        heightA := "100%"
      )
    )
