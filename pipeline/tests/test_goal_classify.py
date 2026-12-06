"""هدف الإعلان app_install: أسماء وهدف المنصة، ومعها كل ما يجب أن يبقى ليد."""
import os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import classify


def ad(name, campaign="", goal="lead", **kw):
    return {"name": name, "campaign": campaign, "goal": goal, **kw}


class AppInstallGoal(unittest.TestCase):
    def test_names_are_app_install(self):
        for name in ("Well App", "Well App | 7161", "V | Women | Cycle Tracking | Reel 3", "Mood Tracking - copy 2",
                     "Fasting | Video 1", "well app install", "تطبيق ويل | ريلز"):
            for goal in ("lead", "other", "traffic"):
                got = classify.apply(ad(name, goal=goal))["goal"]
                self.assertEqual(got, "app_install", (name, goal))

    def test_campaign_name_is_a_fallback_signal(self):
        self.assertEqual(classify.apply(ad("Video 4", "Cycle Tracking | KSA"))["goal"], "app_install")

    def test_lead_ads_stay_lead(self):
        for name, camp in (("IV Drip | Reel", "IV | Leads"), ("Foot Alignment form", "Foot"), ("Midwife care", "Maternity"),
                           ("Breakfast promo", ""), ("Wellness app-less offer", "")):
            self.assertEqual(classify.apply(ad(name, camp))["goal"], "lead", name)

    def test_messages_goal_is_not_overridden_by_name(self):
        self.assertEqual(classify.apply(ad("Well App chat", goal="messages"))["goal"], "messages")

    def test_platform_objective_wins(self):
        for k, v in (("objective", "APP_PROMOTION"), ("objective", "OUTCOME_APP_PROMOTION"), ("objective", "APP_INSTALLS"),
                     ("objective", "APP_EVENTS"), ("subchannel", "APP_CAMPAIGN"), ("channel", "MULTI_CHANNEL")):
            self.assertEqual(classify.apply(ad("Anything", **{k: v}))["goal"], "app_install", (k, v))
        self.assertEqual(classify.apply(ad("Anything", goal="messages", objective="APP_PROMOTION"))["goal"], "app_install")

    def test_other_objectives_do_not_flip(self):
        self.assertEqual(classify.apply(ad("IV", objective="OUTCOME_LEADS"))["goal"], "lead")
        self.assertEqual(classify.apply(ad("IV", goal="other", channel="SEARCH"))["goal"], "other")

    def test_apply_all_and_department_untouched(self):
        ads = {"t1": ad("Well App | 7161"), "m1": ad("IV Drip")}
        classify.apply_all(ads)
        self.assertEqual(ads["t1"]["goal"], "app_install")
        self.assertEqual(ads["m1"]["goal"], "lead")
        self.assertEqual(ads["m1"]["dept"], "iv")


if __name__ == "__main__":
    unittest.main()
