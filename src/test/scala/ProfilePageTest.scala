package lila.app

import play.api.libs.json.*

import lila.core.config.RouteUrl
import lila.core.user.{ Count, KidMode, Profile, RealName, UserEnabled, UserMark, UserMarks }
import lila.ublog.{ UblogBlog, UblogPost }
import lila.ublog.ui.UblogStructuredData

class ProfilePageTest extends munit.FunSuite:

  private val url: RouteUrl = call => Url("https://lichess.org" + call.url)
  private val user = UserModel(
    UserId("alice"),
    UserName("Alice"),
    Count(0, 20, 0, 20, 20),
    UserEnabled.Yes,
    Nil,
    profile = Some(Profile(realName = Some(RealName("Alice A")), bio = Some("Chess </script>"))),
    playTime = None,
    createdAt = java.time.Instant.parse("2021-01-02T03:04:05.123Z"),
    seenAt = None,
    kid = KidMode.No,
    lang = None,
    plan = lila.user.Plan.empty
  )

  private def post(n: Int) =
    val live = UblogPost.Recorded(user.id, user.createdAt.plusSeconds(n.toLong))
    UblogPost.PreviewPost(
      UblogPostId(s"abcdef0$n"),
      UblogBlog.Id.User(user.id),
      s"Post $n",
      "",
      None,
      live,
      None,
      Some(live),
      None,
      Some(n == 1),
      Nil,
      lila.core.i18n.defaultLanguage
    )

  private def page(u: UserModel) =
    UblogStructuredData.profile(
      u,
      url,
      List("https://github.com/alice"),
      Some(17),
      Some(5),
      Some(UblogPost.BlogPreview(10, List(1, 4, 3, 2).map(post)))
    )

  test("profile extends the blog author and counts all posts, not just previews"):
    val json = page(user).get
    val entity = (json \ "mainEntity").as[JsObject]
    val author = UblogStructuredData.authorJson(user, url)
    assertEquals(entity ++ author, entity)
    assertEquals((json \ "@type").as[String], "ProfilePage")
    assertEquals((entity \ "@id").as[String], "https://lichess.org/@/Alice")
    assertEquals(entity \ "url", entity \ "@id")
    assertEquals((entity \ "alternateName").as[String], "Alice A")
    assertEquals((entity \ "sameAs").as[List[String]], List("https://github.com/alice"))
    assertEquals((entity \ "interactionStatistic" \ 0 \ "userInteractionCount").as[Int], 17)
    assertEquals((entity \ "agentInteractionStatistic" \ "userInteractionCount").as[Int], 15)
    val posts = (json \ "hasPart").as[List[JsObject]]
    assertEquals(posts.map(p => (p \ "headline").as[String]), List("Post 4", "Post 3", "Post 2"))
    assertEquals((posts.head \ "author").get, Json.obj("@id" -> "https://lichess.org/@/Alice"))
    assertEquals((posts.head \ "datePublished").as[String], "2021-01-02T03:04:09.123Z")
    assertEquals((json \ "dateCreated").as[String], "2021-01-02T03:04:05.123Z")

  test("the page head contains one safe JSON-LD script even with an HTML closing tag in the bio"):
    val json = page(user).get
    val html = lila.ui
      .Page("Alice")
      .headAppend(UiEnv.structuredData(json))
      .transformHead(
        lila.ui.ScalatagsTemplate.frag()
      )
      .render
    val start = """<script type="application/ld+json">"""
    assert(html.startsWith(start))
    assertEquals(html.indexOf("</script>"), html.length - "</script>".length)
    assertEquals(Json.parse(html.stripPrefix(start).stripSuffix("</script>")), json: JsValue)

  test("kid and shadowbanned profiles never expose personal fields or posts"):
    List(user.copy(kid = KidMode.Yes), user.copy(marks = UserMarks(List(UserMark.troll)))).foreach: u =>
      val json = page(u).get
      assert((json \ "hasPart").isEmpty)
      List("description", "sameAs", "alternateName").foreach: key =>
        assert((json \ "mainEntity" \ key).isEmpty)
        assert((UblogStructuredData.authorJson(u, url) \ key).isEmpty)

  test("closed and deleted profiles are absent"):
    assert(page(user.copy(enabled = UserEnabled.No)).isEmpty)
    assert(page(user.copy(id = UserId.ghost)).isEmpty)

  test("Lichess is an organization and missing values are omitted"):
    val org = user.copy(id = UserId.lichess, username = UserName("Lichess"), profile = None)
    val json = UblogStructuredData.profile(org, url, Nil, None, None, None).get
    val entity = (json \ "mainEntity").as[JsObject]
    assertEquals((entity \ "@type").as[String], "Organization")
    assertEquals(entity, UblogStructuredData.authorJson(org, url))
    assert((json \ "hasPart").isEmpty)
    assert((json \ "dateModified").isEmpty)

  test("hidden blogs are excluded for owners and before refreshing pinned posts"):
    val pinned = UblogPost.BlogPreview(4, List(1, 4, 3).map(post))
    val ordinary = pinned.copy(latests = List(4, 3, 2).map(post))
    given scala.concurrent.ExecutionContext = scala.concurrent.ExecutionContext.parasitic
    def unexpected = fail("a hidden blog must not fetch posts")
    for
      owner <- ordinary.forProfile(true, fuFalse, unexpected)
      visitor <- pinned.forProfile(false, fuFalse, unexpected)
      public <- pinned.forProfile(false, fuTrue, fuccess(ordinary.latests))
      cached <- ordinary.forProfile(false, fail("already public"), fail("already recent"))
    yield
      assertEquals(owner, None)
      assertEquals(visitor, None)
      assertEquals(public, Some(ordinary))
      assertEquals(cached, Some(ordinary))
