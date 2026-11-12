// src/App.jsx
import React, { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, Link } from "react-router-dom";
import Header from './components/Header.jsx';
import PageLayout from "./components/PageLayout.jsx";

/** Lazy imports (match your filesystem) **/
const MainPage               = lazy(() => import("./pages/MainPage.jsx"));

// Author
const AuthorLandingPage      = lazy(() => import("./pages/author/AuthorLandingPage.jsx"));
const AuthorOrcidCallback    = lazy(() => import("./pages/author/AuthorOrcidCallback.jsx"));
const AuthorDashboardPage    = lazy(() => import("./pages/author/AuthorDashboardPage.jsx"));
const AuthorSubmissionPage   = lazy(() => import("./pages/author/AuthorSubmissionPage.jsx"));
const AuthorMarketPage       = lazy(() => import("./pages/author/AuthorMarketPage.jsx"));
const AuthorManageSubmissions= lazy(() => import("./pages/author/AuthorManageSubmissions.jsx"));
const AuthorBrowseMarket     = lazy(() => import("./pages/author/AuthorBrowseMarket"));
const AuthorSubmissionUpload = lazy(() => import("./pages/author/AuthorSubmissionUpload.jsx"));
const AuthorFundingPage      = lazy(() => import("./pages/author/AuthorFundingPage"));
const AuthorTermsPage        = lazy(() => import("./pages/author/AuthorTermsPage.jsx"));
const AuthorJournalSelection = lazy(() => import("./pages/author/AuthorJournalSelectionPage.jsx"));
const AuthorManageBid        = lazy(() => import("./pages/author/AuthorManageBidPage.jsx"));
const AuthorRevisionUploadPage= lazy(() => import("./pages/author/AuthorRevisionUploadPage"));


// Reviewer
const ReviewerLandingPage     = lazy(() => import("./pages/reviewer/ReviewerLandingPage.jsx"));
const ReviewerRegistrationPage= lazy(() => import("./pages/reviewer/ReviewerRegistrationPage"));
const ReviewerOrcidCallback   = lazy(() => import("./pages/reviewer/ReviewerOrcidCallback.jsx"));
const ReviewerDashboardPage   = lazy(() => import("./pages/reviewer/ReviewerDashboardPage.jsx"));
const ReviewerTermsMaintenance= lazy(() => import("./pages/reviewer/ReviewerTermsMaintenance.jsx"));
const ReviewerMarketPage      = lazy(() => import("./pages/reviewer/ReviewerMarketPage.jsx"));
const ReviewerJournalContractsPage = lazy(() => import("./pages/reviewer/ReviewerJournalContractsPage.jsx"));
const ReviewerAuthorMarketPage= lazy(() => import("./pages/reviewer/ReviewerAuthorMarketPage.jsx"));
const ReviewerReviewsPage     = lazy(() => import("./pages/reviewer/ReviewerReviewsPage"));
const ReviewerRequestRevisionPage=lazy(() => import("./pages/reviewer/ReviewerRequestRevisionPage"));
const ReviewerFinalReviewPage = lazy(() => import("./pages/reviewer/ReviewerFinalReviewPage"));

// Library
const LibraryLandingPage     = lazy(() => import("./pages/library/LibraryLandingPage.jsx"));
const LibraryLoginPage       = lazy(() => import("./pages/library/LibraryLoginPage.jsx"));
const LibraryRegisterPage    = lazy(() => import("./pages/library/LibraryRegisterPage.jsx"));
const LibraryOnboardingPage  = lazy(() => import("./pages/library/LibraryOnboardingPage.jsx"));
const VerifyLibraryEmailPage = lazy(() => import("./pages/library/VerifyLibraryEmailPage.jsx"));
const LibraryDashboardPage   = lazy(() => import("./pages/library/LibraryDashboardPage.jsx"));

// Journal
const JournalDashboardPage   = lazy(() => import("./pages/library/journal/JournalDashboardPage.jsx"));
const JournalRegistrationPage= lazy(() => import("./pages/library/journal/JournalRegistrationPage.jsx"));
const ManageJournalsPage     = lazy(() => import("./pages/library/journal/ManageJournalsPage.jsx"));
const SelectJournalsPage     = lazy(() => import("./pages/library/journal/SelectJournalsPage.jsx"));
const JournalTermsMaintenance= lazy(() => import("./pages/library/journal/JournalTermsMaintenance.jsx"));
const JournalMarketPage      = lazy(() => import("./pages/library/journal/JournalMarketPage.jsx"));

// import help for journal registration
const JournalRegistrationHelpPage = lazy(() => import("./pages/library/journal/JournalRegistrationHelpPage.jsx"));

// Reader
const ReaderLandingPage      = lazy(() => import("./pages/reader/ReaderLandingPage.jsx"));

function NotFound() {
  const loc = useLocation();
  return (
    <div className="min-h-screen flex items-center justify-center p-8">
      <div className="max-w-xl text-center">
        <h1 className="text-2xl font-bold mb-2">Not found</h1>
        <p className="text-gray-600 mb-6">
          No route matched: <code>{loc.pathname}</code>
        </p>
        <Link to="/" className="px-4 py-2 rounded bg-blue-600 text-white">Home</Link>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen flex flex-col">
        <Header />
        <PageLayout>
          <Suspense fallback={<div className="p-8">Loading…</div>}>
          <Routes>
            {/* Home */}
            <Route path="/" element={<MainPage />} />

            {/* Author flow */}
            <Route path="/author/landing" element={<AuthorLandingPage />} />
            <Route path="/author/author-orcid-callback" element={<AuthorOrcidCallback />} />
            <Route path="/author-dashboard" element={<AuthorDashboardPage />} />
            <Route path="/author" element={<Navigate to="/author/landing" replace />} />
            <Route path="/author/submission" element={<AuthorSubmissionPage />} />
            <Route path="/author/market" element={<AuthorMarketPage />} />
            <Route path="/author/manage-submissions" element={<AuthorManageSubmissions />} />
            <Route path="/author/browse-market" element={<AuthorBrowseMarket />} />
            <Route path="/author/submission-upload" element={<AuthorSubmissionUpload />} />
            <Route path="/author/funding" element={<AuthorFundingPage />} />
            <Route path="/author/terms" element={<AuthorTermsPage />} />
            <Route path="/author/journal-selection" element={<AuthorJournalSelection />} />
            <Route path="/author/manage-bid" element={<AuthorManageBid />} />
            <Route path="/author/revision-upload" element={<AuthorRevisionUploadPage />} />

            {/* Reviewer */}
            <Route path="/reviewer/landing" element={<ReviewerLandingPage />} />
            <Route path="/reviewer" element={<Navigate to="/reviewer/landing" replace />} />
            <Route path="/reviewer/register" element={<ReviewerRegistrationPage />} />
            <Route path="/reviewer/reviewer-orcid-callback" element={<ReviewerOrcidCallback />} />
            <Route path="/reviewer-dashboard" element={<ReviewerDashboardPage />} />
            <Route path="/reviewer/terms" element={<ReviewerTermsMaintenance />} />
            <Route path="/reviewer/market" element={<ReviewerMarketPage />} />
            <Route path="/reviewer/journal-contracts" element={<ReviewerJournalContractsPage />} />
            <Route path="/reviewer/author-market" element={<ReviewerAuthorMarketPage />} />
            <Route path="/reviewer/reviews" element={<ReviewerReviewsPage />} />
            <Route path="/reviewer/request-revision" element={<ReviewerRequestRevisionPage />} />
            <Route path="/reviewer/reviews/:contractId/final-review" element={<ReviewerFinalReviewPage />}/>

            {/* Library */}
            <Route path="/library/landing" element={<LibraryLandingPage />} />
            <Route path="/library/login" element={<LibraryLoginPage />} />
            <Route path="/library/register" element={<LibraryRegisterPage />} />
            <Route path="/library/onboarding" element={<LibraryOnboardingPage />} />
            <Route path="/library/verify" element={<VerifyLibraryEmailPage />} />
            <Route path="/library-dashboard" element={<LibraryDashboardPage />} />
            <Route path="/library" element={<Navigate to="/library/landing" replace />} />

           
            {/* Journal */}
            <Route path="/library/journal/dashboard" element={<JournalDashboardPage />} />
            <Route path="/library/journal/register"  element={<JournalRegistrationPage />} />
            <Route path="/library/journal/manage"    element={<ManageJournalsPage />} />
            <Route path="/library/journal/help"      element={<JournalRegistrationHelpPage />} />
            <Route path="/library/journal/select"    element={<SelectJournalsPage />} />
            <Route path="/library/journal/terms/:journalId" element={<JournalTermsMaintenance />}/>
            <Route path="/library/journal/market"    element={<JournalMarketPage />}/>

            {/* Reader */}
            <Route path="/reader/landing" element={<ReaderLandingPage />} />
            <Route path="/reader" element={<Navigate to="/reader/landing" replace />} />

            {/* catch-all */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </PageLayout>
    </div>
    </BrowserRouter>
  );
}
