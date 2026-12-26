package lila.ui

import lila.ui.ScalatagsTemplate.*

object SvgHelper:

  def svgUse(src: Path): Tag =
    cachedSvgTag:
      cachedUseTag(href := s"$src#icon")

  private val cachedSvgTag = tag("svg")(
    widthA := "1em",
    heightA := "1em",
    style := "outline:none",
    aria.hidden := "true",
    tabindex := "-1"
  )
  private val cachedUseTag = tag("use")(
    widthA := "100%",
    heightA := "100%"
  )
