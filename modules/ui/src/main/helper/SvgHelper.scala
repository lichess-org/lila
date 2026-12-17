package lila.ui

import lila.ui.ScalatagsTemplate.*

object SvgHelper:

  def svgUse(src: Path, id: String, color: Option[String] = None): Tag =
    svgTag(
      attr("width") := "1em",
      attr("height") := "1em",
      attr("aria-hidden") := "true",
      attr("focusable") := "false",
      color.map(c => attr("color") := c).getOrElse(emptyFrag)
    )(
      tag("use")(
        attr("href") := s"${src.value}#$id",
        attr("width") := "100%",
        attr("height") := "100%"
      )
    )
