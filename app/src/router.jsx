import { lazy } from 'react'
import { createBrowserRouter, Navigate } from 'react-router'
import { loadChunk } from './lib/lazyChunk'
import Layout from './Layout'
import Home from './pages/Home'

const Welcome = lazy(() => loadChunk(() => import('./pages/Welcome')))
const Canteens = lazy(() => loadChunk(() => import('./pages/Canteens')))
const Canteen = lazy(() => loadChunk(() => import('./pages/Canteen')))
const AddCanteen = lazy(() => loadChunk(() => import('./pages/AddCanteen')))
const FoodPosts = lazy(() => loadChunk(() => import('./pages/FoodPosts')))
const Top = lazy(() => loadChunk(() => import('./pages/Top')))
const Profile = lazy(() => loadChunk(() => import('./pages/Profile')))
const UserProfile = lazy(() => loadChunk(() => import('./pages/Profile')).then(module => ({ default: module.UserProfile })))
const PeoplePage = lazy(() => loadChunk(() => import('./pages/PeoplePage')))
const PostDetail = lazy(() => loadChunk(() => import('./pages/PostDetail')))
const Admin = lazy(() => loadChunk(() => import('./pages/Admin')))

export const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <Home /> },
      { path: 'welcome', element: <Welcome /> },
      { path: 'canteens', element: <Canteens /> },
      { path: 'canteens/new', element: <AddCanteen /> },
      { path: 'canteens/:id', element: <Canteen /> },
      { path: 'canteens/:id/foods/:foodId', element: <FoodPosts /> },
      { path: 'top', element: <Top /> },
      { path: 'profile', element: <Profile /> },
      { path: 'u/:id', element: <UserProfile /> },
      { path: 'people', element: <PeoplePage /> },
      { path: 'posts/:id', element: <PostDetail /> },
      { path: 'admin', element: <Admin /> },
      // The feed lives on the landing page; keep old /feed links working.
      { path: 'feed', element: <Navigate to="/" replace /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])
