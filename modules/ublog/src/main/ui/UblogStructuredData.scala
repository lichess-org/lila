package lila.ublog
package ui

import play.api.libs.json.*

import lila.common.Json.given
import lila.core.config.{ NetConfig, RouteUrl }
import lila.ui.{ Helpers, OpenGraph }

final class UblogStructuredData(helpers: Helpers, net: NetConfig):
  import helpers.*

  private given Writes[Instant] = Writes: d =>
    JsString(isoDateTimeFormatter.print(d))

  def apply(user: User, post: UblogPost, image: Option[Url])(using Translate) =
    post.lived.map: live =>
      val author = user
        .is(UserId.lichess)
        .so(lila.ui.bits.organizationJson(net))
        .getOrElse(authorJson(user))
      lila.ui.bits.structuredData("BlogPosting"):
        Json.obj(
          "headline" -> post.title,
          "description" -> post.intro,
          "inLanguage" -> post.language,
          "image" -> image.toList,
          "keywords" -> post.topics,
          "datePublished" -> live.at,
          "dateModified" -> post.updated.map(_.at).getOrElse(live.at),
          "discussionUrl" -> Option.when(~post.discuss)(routeUrl(routes.Ublog.discuss(post.id))),
          "author" -> author,
          "publisher" -> lila.ui.bits.organizationJson(net),
          "isPartOf" -> Json.obj(
            "@type" -> "Blog",
            "@id" -> routeUrl(routes.Ublog.index(user.username)),
            "name" -> trans.ublog.xBlog.txt(user.username),
            "author" -> author
          )
        )

  def openGraph(user: User, post: UblogPost, image: Option[Url]) =
    OpenGraph(
      `type` = "article",
      image = image,
      title = post.title,
      url = routeUrl(routes.Ublog.post(user.username, post.slug, post.id)),
      description = post.intro,
      extra = List(
        post.lived.map(l => ("article:published_time", isoDateTimeFormatter.print(l.at))),
        post.updated.map(u => ("article:modified_time", isoDateTimeFormatter.print(u.at))),
        ("article:author", routeUrl(routes.User.show(user.username)).value).some
      ).flatten ::: post.topics.map(t => ("article:tag", t.value))
    )

object UblogStructuredData:

  private def publicDetails(user: User) = user.kid.no && !user.marks.troll

  def authorJson(user: User, routeUrl: RouteUrl): JsObject =
    val url = routeUrl(routes.User.show(user.username))
    Json
      .obj(
        "@type" -> (if user.is(UserId.lichess) then "Organization" else "Person"),
        "@id" -> url,
        "url" -> url,
        "name" -> user.username
      )
      .add("honorificPrefix" -> user.title)
      .add("alternateName" -> publicDetails(user).so(user.profileOrDefault.nonEmptyRealName))

  private def counter(action: String, count: Int) = Json.obj(
    "@type" -> "InteractionCounter",
    "interactionType" -> s"https://schema.org/$action",
    "userInteractionCount" -> count
  )

  def profile(
      user: User,
      routeUrl: RouteUrl,
      links: => List[String],
      followers: Option[Int],
      forumPosts: Option[Int],
      blog: Option[UblogPost.BlogPreview]
  ): Option[JsObject] =
    (user.enabled.yes && user.id.noGhost).option:
      val details = publicDetails(user)
      val entity = authorJson(user, routeUrl)
        .add("description" -> details.so(user.profileOrDefault.nonEmptyBio))
        .add("sameAs" -> details.option(links).filter(_.nonEmpty))
        .add("interactionStatistic" -> followers.map(n => List(counter("FollowAction", n))))
        .add(
          "agentInteractionStatistic" -> forumPosts.map(n => counter("WriteAction", n + blog.so(_.nbPosts)))
        )
      val posts = details
        .so(blog.so(_.latests))
        .flatMap: post =>
          post.lived.map(live => live.at -> post)
      val parts = posts
        .sortBy(_._1)
        .reverse
        .take(3)
        .map: (at, post) =>
          Json.obj(
            "@type" -> "BlogPosting",
            "headline" -> escapeHtmlRaw(post.title),
            "url" -> routeUrl(routes.Ublog.post(user.username, post.slug, post.id)),
            "datePublished" -> isoDateTimeFormatter.print(at),
            "author" -> Json.obj("@id" -> routeUrl(routes.User.show(user.username)))
          )
      lila.ui.bits.structuredDataJson("ProfilePage"):
        Json
          .obj("dateCreated" -> isoDateTimeFormatter.print(user.createdAt), "mainEntity" -> entity)
          .add("hasPart" -> parts.some.filter(_.nonEmpty))
